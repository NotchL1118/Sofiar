"""Sculpt Sofia's lower face in bind space and carry every expression through it."""
import numpy as np
from ears import paint_ears


def smooth(a, b, v):
    t = np.clip((v-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def sculpt(points):
    result = np.asarray(points, dtype=np.float64).copy()
    x, y, z = points.T
    sx = x + .0003
    a = np.abs(sx)
    side = np.sign(sx)

    # Work around the mandible in three dimensions. The mandibular body runs
    # back from the chin to the angle, where the ramus rises towards the ear.
    # The fitted ellipsoids also deform the skin shell on the back of the neck.
    def pad(x0, y0, z0, w, h, d):
        return np.exp(-((a-x0)/w)**2 - ((y-y0)/h)**2 - ((z-z0)/d)**2)

    angle = pad(.062, 1.402, -.008, .024, .022, .032)
    ramus = pad(.076, 1.419, -.007, .019, .030, .026)
    arch = pad(.072, 1.439, .025, .025, .019, .043)
    cheek = pad(.053, 1.409, .054, .025, .025, .028)
    jaw_body = pad(.051, 1.386, .032, .023, .018, .034)
    chin = pad(0, 1.362, .066, .027, .017, .032)
    lower_cheek = pad(.061,1.393,.033,.026,.024,.040)
    chin_sides = pad(.026,1.370,.057,.023,.016,.035)
    result[:, 0] += side * (.0016*angle + .0034*ramus + .0028*arch + .0013*cheek - .0043*lower_cheek)
    result[:, 1] += -.0085*angle - .0018*jaw_body - .0032*chin - .0042*chin_sides
    result[:, 2] += -.0050*angle + .0024*cheek + .0048*chin

    # The CC0 pinna flares sideways, particularly at its lower posterior rim.
    # Fold it towards the skull about its anterior attachment, then round the
    # lobule forward and broaden the upper helix towards the back of the head.
    pinna = smooth(.064, .081, a) * (1-smooth(-.011, .006, z))
    pinna *= smooth(1.397, 1.418, y) * (1-smooth(1.469, 1.484, y)) * smooth(-.060, -.038, z)
    ear_y = np.clip((y-1.441)/.029, -1.3, 1.2)
    fold = .45 * .007 * np.logaddexp(0,(a-.077)/.007)
    upper_rim = pad(.095,1.461,-.024,.015,.013,.018)
    result[:, 0] += side * (-pinna*fold + .0027*upper_rim)
    result[:, 1] += pinna*(-.11*(y-1.441) + .002)
    result[:, 2] += pinna*(-.0030 - .0048*ear_y)
    # The low attachment of the lobule and preauricular skin must not form a
    # shelf over the ramus. Lift it into the ear and soften the inferior notch.
    lobule = pad(.078, 1.406, -.015, .017, .013, .017)
    result[:, 1] += .0050*lobule
    result[:, 2] -= .0024*lobule

    front = smooth(.018,.064,z) * smooth(1.33, 1.36, y)
    bridge = np.exp(-(sx/.0115)**2 - ((y-1.426)/.017)**2)
    alae = np.exp(-((a-.009)/.006)**2 - ((y-1.408)/.0065)**2)
    tip = np.exp(-(sx/.0045)**2 - ((y-1.412)/.004)**2)
    lips = np.exp(-(sx/.022)**4 - ((y-1.388)/.008)**2)
    result[:,2] += front*(.0023*bridge + .0021*alae - .0011*tip + .0018*lips)
    return result


def transformed_normals(points, normals):
    # Transform artist-authored normals by the inverse transpose of the sculpt's
    # Jacobian. This preserves soft anime shading around the nose and eyelids.
    eps = .00005
    axes = np.eye(3)*eps
    jacobian = np.stack([(sculpt(points+axis)-sculpt(points-axis))/(2*eps) for axis in axes], axis=2)
    normals = np.linalg.solve(jacobian.transpose(0,2,1), normals[...,None])[:,:,0]
    return normals/np.maximum(np.linalg.norm(normals,axis=1,keepdims=True),1e-12)


def refine_outline(g, primitive, vertices, normals):
    """Add curved midpoints on the sparse cheek and jaw edges, retaining UV seams."""
    triangles = g.read(primitive['indices']).reshape(-1,3)
    edges = np.unique(np.sort(np.concatenate((triangles[:,[0,1]], triangles[:,[1,2]], triangles[:,[2,0]])),axis=1),axis=0)
    a, b = edges.T
    middle = (vertices[a]+vertices[b])*.5
    width, height, depth = np.abs(middle[:,0]+.0003), middle[:,1], middle[:,2]
    length = np.linalg.norm(vertices[a]-vertices[b], axis=1)
    select = (height<1.430)&(height>1.35)&(depth>.006)&(width<.09)&(length>.0105)
    # Spend the extra fine edges only on the low turn of the mandibular silhouette.
    outline_y = np.interp(width, [.035,.044,.052,.060,.068,.075],
                          [1.371,1.377,1.383,1.390,1.402,1.419])
    select |= (width>.035)&(width<.074)&(abs(height-outline_y)<.013)&(depth>.012)&(length>.006)
    # Keep the existing lip and eye boundary topology so the lids and lips seal.
    select &= ((width>.025)|(height<1.373)) & ((width>.065)|(height<1.418))
    # Refine the posterior pinna and the transition into the ramus. The two
    # UV islands keep their own vertices while sharing the same curved shape.
    ear_edge = (width>.066)&(height>1.40)&(height<1.472)&(depth<.008)&(depth>-.047)
    select |= ear_edge & (length>.0065)
    edges = edges[select]; a, b = edges.T
    chord = vertices[b]-vertices[a]
    # The cubic Hermite midpoint from the projected endpoint tangents. Limit the
    # correction near intentional creases and original shape-key boundaries.
    lift = (normals[b]*np.sum(chord*normals[b],axis=1)[:,None] - normals[a]*np.sum(chord*normals[a],axis=1)[:,None])/8
    lift = np.clip(lift, -.0018, .0018)
    edge_vertices = {tuple(edge):len(vertices)+i for i,edge in enumerate(edges)}
    def midpoint(i,j):
        return edge_vertices.get((min(i,j),max(i,j)))
    faces=[]
    for tri in triangles:
        i,j,k=tri
        mids=[midpoint(i,j),midpoint(j,k),midpoint(k,i)]
        count=sum(n is not None for n in mids)
        if count==0:
            faces.append(tri)
        elif count==3:
            u,v,w=mids
            faces.extend(((i,u,w),(u,j,v),(w,v,k),(w,u,v)))
        else:
            # Rotate the triangle to make the split edge first (one midpoint),
            # or the unsplit edge last (two midpoints), retaining its winding.
            n=next(i for i,m in enumerate(mids) if m is not None) if count==1 else (mids.index(None)+1)%3
            i,j,k=np.roll(tri,-n);u,v,_=mids[n:]+mids[:n]
            if count==1:
                faces.extend(((i,u,k),(u,j,k)))
            else:
                faces.extend(((i,u,k),(u,j,v),(u,v,k)))
    attrs=primitive['attributes']
    uv=g.read(attrs['TEXCOORD_0']); uv=np.concatenate((uv,(uv[a]+uv[b])*.5))
    attrs['TEXCOORD_0']=g.accessor(uv,'VEC2')
    ids=g.read(attrs['JOINTS_0']); weights=g.read(attrs['WEIGHTS_0'])
    newid=[]; newweight=[]
    for i,j in edges:
        combined={}
        for bone,weight in zip(np.concatenate((ids[i],ids[j])), np.concatenate((weights[i],weights[j]))):
            if weight>0:
                combined[int(bone)]=combined.get(int(bone),0)+float(weight)*.5
        ordered=sorted(combined.items(), key=lambda pair:-pair[1])[:4]
        ordered += [(0,0)]*(4-len(ordered))
        new_ids,new_weights=zip(*ordered)
        newid.append(new_ids);newweight.append(np.asarray(new_weights)/sum(new_weights))
    attrs['JOINTS_0']=g.accessor(np.vstack((ids,newid)),'VEC4',5123)
    attrs['WEIGHTS_0']=g.accessor(np.vstack((weights,newweight)),'VEC4')
    primitive['indices']=g.accessor(faces,'SCALAR',5123)
    mid_normals=normals[a]+normals[b]
    mid_normals/=np.maximum(np.linalg.norm(mid_normals,axis=1,keepdims=True),1e-12)
    new_vertices=np.vstack((vertices,(vertices[a]+vertices[b])*.5+lift))
    return new_vertices, np.vstack((normals,mid_normals)), edges


def sculpt_face(g):
    skin = next(p for mesh in g.j['meshes'] for p in mesh['primitives']
                if 'Face_00_SKIN' in g.j['materials'][p['material']]['name'])
    paint_ears(g,skin)
    for mesh in g.j['meshes']:
        is_face=mesh['name'].startswith('Face')
        for p in mesh['primitives']:
            mat=g.j['materials'][p['material']]['name']
            # Move the back half of the head on the Body primitive with the same
            # field. It shares the seam around the ears and underside of the jaw.
            if not is_face and 'Body_00_SKIN' not in mat:
                continue
            attr=p['attributes']; base=g.read(attr['POSITION']); norms=g.read(attr['NORMAL'])
            edges=None
            if 'Face_00_SKIN' in mat or 'Body_00_SKIN' in mat:
                # Both halves of their shared jaw edge need the same curved
                # midpoint, otherwise a thin crack opens in side lighting.
                base,norms,edges=refine_outline(g,p,base,norms)
            base=base.astype(float)
            new=sculpt(base)
            attr['POSITION']=g.accessor(new,'VEC3',bounds=True)
            attr['NORMAL']=g.accessor(transformed_normals(base,norms),'VEC3')
            saved={}
            for target in p.get('targets',[]):
                old=target.get('POSITION')
                if old is None:
                    continue
                if old not in saved:
                    delta=g.read(old)
                    if edges is not None:
                        a,b=edges.T
                        delta=np.vstack((delta,(delta[a]+delta[b])*.5))
                    if edges is None and not np.any(delta):
                        saved[old]=old
                    else:
                        # Transform each posed vertex, then take its delta from the
                        # sculpted neutral. This keeps lids, lashes and lips aligned.
                        saved[old]=g.accessor(sculpt(base+delta)-new,'VEC3',bounds=True)
                target['POSITION']=saved[old]
