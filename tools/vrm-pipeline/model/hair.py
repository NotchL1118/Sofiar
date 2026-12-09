"""Sofia's combed, inward-curving bob, humanoid hair springs and gold temple slide."""
import math
import numpy as np
from PIL import Image


def linear(rgb):
    c = np.asarray(rgb, dtype=float) / 255
    return np.where(c < .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4).tolist()


def add_clip(g, positions):
    # The star's bar follows the slope across the physical left temple (+X).
    head = g.bones['head']
    head_matrix = g.matrices()[head]
    center_x, center_y = .077, 1.505
    near = (abs(positions[:,0]-center_x) < .008) & (abs(positions[:,1]-center_y) < .009)
    z = np.max(positions[near, 2])
    origin = np.array([center_x, center_y, z + .0014])
    normal = np.array([.54, .19, .82]); normal /= np.linalg.norm(normal)
    horizontal = np.array([.80, .23, -.58]); horizontal -= normal*np.dot(horizontal,normal); horizontal /= np.linalg.norm(horizontal)
    vertical = np.cross(normal, horizontal)
    # Separate warm facets keep the metallic silhouette legible in MToon lighting.
    colors = [(225,168,85), (255,213,141), (158,108,57)]
    mats = [g.material('Clip • ' + title, linear(color), [.78,.67,.51], outline=0)
            for title,color in zip(('honey gold','lit bevel','dark bevel'), colors)]
    surfaces = [[] for _ in mats]
    def point(x, y, depth):
        return origin + horizontal*x + vertical*y + normal*depth
    def polygon(coords, ridge, thickness, center=(0,0)):
        for i, (ax,ay) in enumerate(coords):
            bx,by = coords[(i+1)%len(coords)]
            a, b = point(ax,ay,0), point(bx,by,0)
            a2, b2 = point(ax,ay,-thickness), point(bx,by,-thickness)
            surfaces[0 if i%3 else 1].append([a, b, point(*center,ridge)])
            surfaces[2].extend(([b,a,a2], [b,a2,b2], [b2,a2,point(*center,-thickness)]))
    polygon([(-.030,-.00115),(.010,-.00115),(.011,0),(.010,.00115),(-.030,.00115),(-.031,0)],.0007,.0012,(-.009,0))
    star = [(0,-.0125),(.003,-.003),(.017,0),(.003,.003),(0,.013),(-.0028,.003),(-.013,0),(-.0028,-.003)]
    polygon([(x*1.18,y*1.18) for x,y in star],.0027,.0012)
    primitives = []
    world_to_head = np.linalg.inv(head_matrix)
    for material, triangles in zip(mats, surfaces):
        verts = np.asarray(triangles).reshape(-1,3)
        verts = verts @ world_to_head[:3,:3].T + world_to_head[:3,3]
        tri = verts.reshape(-1,3,3)
        norm = np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]); norm /= np.linalg.norm(norm,axis=1)[:,None]
        primitives.append({'attributes': {'POSITION':g.accessor(verts,'VEC3',bounds=True),'NORMAL':g.accessor(norm.repeat(3,axis=0),'VEC3')},
                           'indices':g.accessor(np.arange(len(verts)),'SCALAR',5123), 'material':material,'mode':4})
    mesh_id = len(g.j['meshes']); g.j['meshes'].append({'name':'Sofia left temple • star and slide','primitives':primitives})
    node_id = len(g.j['nodes']); g.j['nodes'].append({'name':'Sofia • left gold four-point star','mesh':mesh_id})
    g.j['nodes'][head].setdefault('children',[]).append(node_id)


def collision_groups(g):
    spring = g.j['extensions']['VRMC_springBone']
    world = g.matrices()
    new_groups = []
    for bone, start, end, radius in [
        ('head',(0,1.440,-.003),(0,1.523,-.006),.074),
        ('neck',(0,1.310,-.010),(0,1.366,-.012),.047),
        ('upperChest',(-.058,1.270,-.016),(.058,1.270,-.016),.045),
        ('leftShoulder',(.040,1.282,-.016),(.117,1.266,-.016),.036),
        ('rightShoulder',(-.040,1.282,-.016),(-.117,1.266,-.016),.036),
    ]:
        node = g.bones[bone]; inv = np.linalg.inv(world[node])
        def to_local(coords):
            return (inv[:3,:3]@coords + inv[:3,3]).tolist()
        collider = {'node':node, 'shape':{'capsule':{'offset':to_local(start), 'tail':to_local(end), 'radius':radius}}}
        index = len(spring['colliders']); spring['colliders'].append(collider)
        new_groups.append(len(spring['colliderGroups']))
        spring['colliderGroups'].append({'name':'Sofia hair • '+bone, 'colliders':[index]})
    return new_groups


TAU = 2*math.pi
TOP = 1.621
EQUATOR = 1.491
CROWN_PART = -.013


def smooth(a, b, x):
    x = np.clip((x-a)/(b-a), 0., 1.)
    return x*x*(3-2*x)


def envelope(y):
    """Horizontal ellipses, in metres, of the crown, temples and tucked-in ends."""
    if y > EQUATOR:
        s = math.sqrt(max(.00001, 1-((y-EQUATOR)/(TOP-EQUATOR))**2))
        return CROWN_PART*(1-s)**1.55, -.011, .123*s, .123*s, .136*s
    body = smooth(1.491, 1.394, y)
    turn = smooth(1.399, 1.316, y)
    return (0., -.011-.004*body, .123+.007*body-.041*turn,
            .123-.010*body-.024*turn, .136-.001*body-.030*turn)


def circle(y, theta, relief=0.):
    cx, cz, rx, rf, rb = envelope(y)
    s, c = math.sin(theta), math.cos(theta)
    rz = rf if c > 0 else rb
    return np.array([cx+(rx+relief)*s, y, cz+(rz+relief)*c])


def signed_theta(theta):
    return (theta+math.pi)%TAU-math.pi


def hem(theta):
    a = signed_theta(theta)
    # The part above the left ear is pinned back. The opposite temple drapes down.
    side = abs(a)
    temple = smooth(.63,.99 if a > 0 else .94,side)
    ear = smooth(1.04,1.36,side)
    back = smooth(1.30 if a > 0 else 1.17,1.90 if a > 0 else 1.72,side)
    scallop = .0050*math.cos(3*a-.56)+.003*math.sin(5*a+.7)
    # Short bevels part the hem where broad groups of hair turn underneath.
    for angle, size, span in [(1.44,.007,.08),(1.93,.014,.15),(2.48,.006,.095),(2.82,.011,.11),
                              (-2.99,.009,.11),(-2.46,.007,.085),(-1.93,.015,.15),(-1.58,.007,.08)]:
        delta = signed_theta(a-angle)
        scallop += size*max(0., 1.-abs(delta)/span)**1.2
    rear = smooth(1.7, 2.8, side)
    hairline = .0065*math.sin(3*a+.68)+.004*math.sin(6*a-1.)
    above_ear = 1.526+hairline*(1-temple) - (.099 if a > 0 else .108)*temple + (.024 if a>0 else .016)*ear
    return (1-back)*above_ear + back*(1.333-.017*rear+scallop)


def shaped_angle(theta, v):
    a = signed_theta(theta)
    y = TOP-(TOP-hem(theta))*(.5-.5*math.cos(v*math.pi))
    flow = .19*math.sin(theta+.48)*v + .15*math.sin(2*theta+.54)*math.sin(math.pi*v)
    flow += .09*math.cos(3*theta-.56)*v*v
    tuck = smooth(.78, 1.13, a)*(1-smooth(1.55, 2.20, a))
    flow += .10*tuck*math.sin(v*math.pi)**2
    front_edge = smooth(.87, 1.37, abs(a))*(1-smooth(1.64, 2.31, abs(a)))
    flow -= math.copysign(.54, a) * front_edge*smooth(1.437, 1.337, y)
    return theta + flow


def crown_part(point):
    x,y,z = point
    path = CROWN_PART+.12*(z+.011)+.48*(z+.011)**2
    d = (x-path)/.0095
    # Two low sweeps meet on a short, gently curved part at the crown.
    point[1] += smooth(1.589,1.612,y)*(.0006- .0033*math.exp(-d*d))
    return point


def mane_point(theta, v):
    y = TOP-(TOP-hem(theta))*(.5-.5*math.cos(v*math.pi))
    phase = 13*theta + .81*math.sin(3*theta-.46) + .48*math.sin(5*theta+v)
    # Broad combed planes taper into one another; the hem has a gently scalloped cut.
    groove = max(0., .5+.5*math.cos(phase))**8
    relief = (.0007*math.sin(phase-.65)-.0013*groove)*smooth(.13,.50,v)*math.sin(math.pi*v*.88)
    a = shaped_angle(theta, v)
    ear_line = smooth(.72,1.19,abs(signed_theta(theta)))*(1-smooth(1.65,2.04,abs(signed_theta(theta))))
    relief -= .014*ear_line*smooth(1.538,1.448,y)*(1-smooth(1.404,1.35,y))
    relief -= .0025*(1-smooth(.70,1.17,abs(signed_theta(theta))))*smooth(1.553,1.521,y)
    return crown_part(circle(y, a, relief))


def painted_fibres(sheet):
    """A matte navy fill with broad, broken indigo brush marks along the comb lines."""
    h, w = 1024, 1536 if sheet == 'mane' else 1024
    v, u = np.mgrid[:h, :w].astype('float32')
    u /= w
    v /= h
    phase = TAU*u
    if sheet == 'mane':
        coord = u + .019*np.sin(phase+.78)*np.sin(math.pi*v) + .010*np.sin(2*phase+.25)*v*v
        lobes = 13
        frequency = 54
    else:
        # Eight atlas regions give adjoining fringe panels independent brushwork.
        coord = u + .002*np.sin(5*phase+6*v)
        lobes = 10
        frequency = 37
    major = TAU*lobes*coord + .76*np.sin(3*phase-.46)+.44*np.sin(5*phase+v)
    crown = smooth(.09,.34,v)
    light = .49 + crown*(.058*np.sin(major-.75) - .048*(.5+.5*np.cos(major))**8)
    band = np.exp(-((v-.36-.087*np.sin(2*phase+.27))/.17)**2)
    light += band*(.143+.075*np.sin(3*phase+.5))
    light += .035*np.sin(phase+.7) - .08*smooth(.67, 1., v)
    # Broken brush strokes vary in width, length, tone and direction. Keep a small
    # number visible at companion size and finer strokes for a portrait close-up.
    rng = np.random.default_rng(340 if sheet=='mane' else 126)
    count = 75 if sheet=='mane' else 93
    for i in range(count):
        u0=(i+rng.uniform(.00,.88))/count
        v0=rng.uniform(.01,.38); v1=rng.uniform(.64,1.18)
        direction = rng.uniform(-.007,.009)
        path = u0+direction*(v-v0)+.0025*np.sin(v*6.4+6*u0)
        distance = np.abs(coord-path)
        du = np.minimum(distance,np.abs(1-distance))
        width = rng.uniform(.0007,.0024)
        tip = smooth(v0,v0+.12,v)*(1-smooth(v1-.17,v1,v))
        stroke = np.exp(-np.square(du/width))*tip
        light += stroke * (rng.uniform(.06,.17) if i%3 else -rng.uniform(.08,.19)) * (.6+.4*band)
    # Short reflected marks follow selected groups of fibres, never an unbroken
    # stripe across the head. Most of the hair stays matte between these marks.
    for i in range(45):
        x = rng.uniform(.01,.99)
        cy = (.33 if sheet=='mane' else .57) + .11*math.cos(12*x+.3) + rng.uniform(-.065,.065)
        distance = coord-x-rng.uniform(-.018,.018)*(v-cy)
        radius = rng.uniform(.0009,.0027)
        light += rng.uniform(.075,.21)*np.exp(-(distance/radius)**2-((v-cy)/rng.uniform(.025,.068))**4)
    if sheet=='mane':
        for cluster in [.027,.087,.143,.26,.37,.475,.566,.673,.763,.847,.935,.972]:
            height = rng.uniform(.27,.47)
            for du in [-.003,.0025]:
                cy = height+rng.uniform(-.018,.018)
                dx = coord-cluster-du+.018*(v-cy)
                dx = np.minimum(abs(dx),np.abs(1-abs(dx)))
                light += .28*np.exp(-(dx/rng.uniform(.0013,.0025))**2-((v-cy)/rng.uniform(.035,.058))**4)
    if sheet=='fringe':
        cut = (9*u)%1.
        edge = np.exp(-((cut-.075)/.075)**2)+.60*np.exp(-((cut-.93)/.055)**2)
        light -= .17*edge*smooth(.29,.65,v)
    lo = np.array((44, 42, 62))
    hi = np.array((127, 126, 158))
    light = np.clip(light, 0, 1)
    return Image.fromarray(np.rint(lo+(hi-lo)*light[:, :, None]).astype('uint8'))


def hair_material(g, name, image):
    tex = g.texture(name+' • comb direction', image)
    index = g.material(name, [1, 1, 1], [.75, .74, .83], tex, 0.)
    material = g.j['materials'][index]
    material['doubleSided'] = True
    toon = material['extensions']['VRMC_materials_mtoon']
    toon.update(shadingToonyFactor=.63, shadingShiftFactor=-.10, giEqualizationFactor=.85,
                outlineColorFactor=linear((42, 39, 54)), outlineLightingMixFactor=.56)
    return index


class Surface:
    def __init__(self):
        self.points, self.uv, self.influences, self.tris = [], [], [], []

    def vertex(self, xyz, uv, influence):
        self.points.append(xyz)
        self.uv.append(uv)
        self.influences.append(influence)
        return len(self.points)-1

    def connect(self, previous, row, reverse=False):
        for a, b, c, d in zip(previous[:-1], previous[1:], row[1:], row[:-1]):
            self.tris.extend(((a, b, c), (a, c, d)) if reverse else ((a, c, b), (a, d, c)))

    def primitive(self, g, material):
        p = np.array(self.points)
        tris = np.array(self.tris)
        a,b,c = p[tris].transpose(1,0,2)
        raw = np.cross(b-a,c-a)
        weights = np.linalg.norm(raw, axis=1)
        tris = tris[weights>1e-12]
        raw = raw[weights>1e-12]
        n = np.zeros_like(p)
        for col in tris.T:
            np.add.at(n, col, raw)
        _, key = np.unique(p.round(6), axis=0, return_inverse=True)
        seamless = np.zeros((key.max()+1,3))
        np.add.at(seamless, key, n)
        n = seamless[key]
        n /= np.maximum(np.linalg.norm(n, axis=1)[:,None], 1e-12)
        empty = np.linalg.norm(n, axis=1)<.5
        n[empty] = [0, 1, 0]
        # Both the underlying cap and the roots of the front locks grow off the
        # same rounded scalp. Shared anatomical normals avoid a lighting seam
        # where their surfaces come together above the forehead.
        y = p[:,1]
        scalp = np.stack(((p[:,0]-CROWN_PART*.28)/.123**2,
                          (y-EQUATOR)/(TOP-EQUATOR)**2,
                          (p[:,2]+.011)/np.where(p[:,2]>-.011,.123,.136)**2),axis=-1)
        scalp /= np.maximum(1e-8, np.linalg.norm(scalp,axis=1))[:,None]
        mix = smooth(1.497,1.535,y)[:,None]
        n = (1-mix)*n+mix*scalp
        n /= np.maximum(np.linalg.norm(n,axis=1)[:,None], 1e-8)
        j = np.zeros((len(p), 4), 'uint16')
        w = np.zeros((len(p), 4))
        for i, weights in enumerate(self.influences):
            ordered = sorted(((k, v) for k,v in weights.items() if v>1e-6), key=lambda x:-x[1])[:4]
            for k, (joint, amount) in enumerate(ordered):
                j[i,k],w[i,k] = joint,amount
            w[i] /= w[i].sum()
        return {'attributes':{'POSITION':g.accessor(p,'VEC3',bounds=True),'NORMAL':g.accessor(n,'VEC3'),
                'TEXCOORD_0':g.accessor(self.uv,'VEC2'),'JOINTS_0':g.accessor(j,'VEC4',5123),
                'WEIGHTS_0':g.accessor(w,'VEC4')},'indices':g.accessor(tris,'SCALAR',5123),'material':material}


class HairRig:
    def __init__(self, g, groups):
        self.g = g
        self.head = g.bones['head']
        self.joints = [self.head]
        self.head_world = g.matrices()[self.head]
        self.groups = groups
        self.mane = []

    def chain(self, name, points, fringe=False):
        parent = self.head
        root_inverse = np.linalg.inv(self.head_world)
        last = np.zeros(3)
        indices = []
        nodes = []
        for k, point in enumerate(points):
            local = root_inverse[:3,:3]@point+root_inverse[:3,3]
            i = len(self.g.j['nodes'])
            self.g.j['nodes'][parent].setdefault('children', []).append(i)
            self.g.j['nodes'].append({'name':f'SofiaHair_{name}_{k}', 'translation':(local-last).tolist()})
            indices.append(len(self.joints))
            nodes.append(i)
            self.joints.append(i)
            parent, last = i, local
        joints = [{'node':n,'hitRadius':.004 if fringe else .006,'stiffness':1.24 if fringe else .96,
                   'gravityPower':.004 if fringe else .016,'gravityDir':[0,-1,0],
                   'dragForce':.59 if fringe else .53} for n in nodes]
        self.g.j['extensions']['VRMC_springBone']['springs'].append(
            {'name':name, 'joints':joints,'colliderGroups':self.groups})
        return indices, [p[1] for p in points]

    @staticmethod
    def weights(chain, y):
        indices, levels = chain
        # The crown remains rigid. Adjacent spring sections start sharing the
        # surface before each pivot, as on a continuous painted lock.
        if y >= levels[0]+.012:
            return {0:1.}
        levels = [levels[0]+.012]+[v-.010 for v in levels[:-1]]
        ids = [0]+indices[:-1]
        for top,bottom,a,b in zip(levels,levels[1:],ids,ids[1:]):
            if y >= bottom:
                t = float(smooth(top,bottom,y))
                return {a:1-t,b:t}
        return {ids[-1]:1.}

    def curtain_weights(self, theta, y):
        theta = theta%TAU
        angles = [c[0] for c in self.mane]
        idx = np.searchsorted(angles,theta)
        left, right = self.mane[(idx-1)%len(angles)], self.mane[idx%len(angles)]
        u = (theta-left[0])%TAU / ((right[0]-left[0])%TAU)
        out = {}
        for c, blend in ((left, 1-u),(right, u)):
            for k,v in self.weights(c[1], y).items():
                out[k] = out.get(k,0.)+blend*v
        return out

    def skin(self, node):
        world = self.g.matrices()
        inverse = np.array([np.linalg.inv(world[j]).T.flatten() for j in self.joints])
        index = len(self.g.j['skins'])
        self.g.j['skins'].append({'name':'Sofia • bob skin','joints':self.joints,'skeleton':self.head,
                                  'inverseBindMatrices':self.g.accessor(inverse,'MAT4')})
        node['skin'] = index


def make_curtain(g, rig, material):
    surf = Surface()
    for deg in [70, 95, 128, 162, 198, 232, 265, 290]:
        a = math.radians(deg)
        t = [.58,.72,.85,.98]
        rig.mane.append((a, rig.chain(f'Bob_{deg}', [mane_point(a, v) for v in t])))
    columns = 144
    rows = 48
    angles = np.linspace(0,TAU,columns+1)
    previous = None
    def texture_height(y):
        # The light band follows the physical crown through to the fringe.
        # Normalising by each lock's length would paint a dark horizontal
        # stripe where the short foundation ends above the eyebrows.
        return math.acos(np.clip(1-2*(TOP-y)/(TOP-1.303),-1.,1.))/math.pi
    for i in range(rows+1):
        # Leave the pole infinitesimally round; the centre fan closes the crown.
        v = .003+i/rows*.997
        row = []
        for j, theta in enumerate(angles):
            point = mane_point(theta,v)
            row.append(surf.vertex(point,(j/columns,texture_height(point[1])),rig.curtain_weights(theta,point[1])))
        if previous is not None:
            surf.connect(previous,row)
        else:
            center = surf.vertex(crown_part(np.array([CROWN_PART, TOP+.00002, -.011])),(.5,0),{0:1})
            surf.tris.extend((center,row[j],row[j+1]) for j in range(columns))
        previous = row
    for t in [.28,.65,1.]:
        row=[]
        for j,theta in enumerate(angles):
            point = mane_point(theta,1.)
            long = smooth(1.495,1.350,point[1])
            radial = np.array([math.sin(theta),0,math.cos(theta)])
            point -= radial*t*(.00025+.01075*long)
            point[1] += (.00015+.00485*long)*t*t
            row.append(surf.vertex(point, (j/columns,texture_height(point[1])), rig.curtain_weights(theta, point[1])))
        surf.connect(previous,row)
        previous = row
    return surf, surf.primitive(g,material)


def bezier(values, t):
    a,b,c,d = np.asarray(values)
    return (1-t)**3*a+3*(1-t)**2*t*b+3*(1-t)*t*t*c+t**3*d


def blend_roots(curtain, mane, locks, count):
    """Transfer the underlying comb lines to every overlapping fringe root."""
    bang = np.asarray(painted_fibres('fringe')).astype(float)
    hair = np.asarray(mane)
    h,w = bang.shape[:2]
    scalp_points = np.asarray(curtain.points)
    scalp_norm = np.sum(scalp_points**2,axis=1)
    uv = np.asarray(curtain.uv)
    rows, cols = 33,11
    geometry = np.asarray(locks.points).reshape(count,rows,cols,3)
    for index,grid in enumerate(geometry):
        points = grid.reshape(-1,3)
        d2 = np.maximum(0., np.sum(points**2,axis=1)[:,None]+scalp_norm-2*(points@scalp_points.T))
        ids = np.argpartition(d2,4,axis=1)[:,:5]
        weights = (1/np.maximum(np.take_along_axis(d2,ids,axis=1),.00015**2)).reshape(rows,cols,5)
        ids = ids.reshape(rows,cols,5)
        weights /= weights.sum(axis=-1,keepdims=True)
        # All fringe roots are on the front hemisphere, crossing the atlas seam.
        us = np.sum(((uv[ids,0]+.5)%1-.5)*weights,axis=-1)
        vs = np.sum(uv[ids,1]*weights,axis=-1)
        x0 = math.floor(w*(index+.045)/count)
        x1 = math.ceil(w*(index+.955)/count)
        def enlarge(values):
            return np.asarray(Image.fromarray(values.astype('float32')).resize((x1-x0,h),Image.Resampling.BILINEAR))
        u,v,y = enlarge(us),enlarge(vs),enlarge(grid[:,:,1])
        source = hair[np.clip(np.rint(v*(hair.shape[0]-1)).astype(int),0,hair.shape[0]-1),
                      np.rint(u*hair.shape[1]).astype(int)%hair.shape[1]]
        amount = smooth(1.501,1.529,y)[:,:,None]
        bang[:,x0:x1] = bang[:,x0:x1]*(1-amount)+source*amount
        # Padding prevents mipmaps from borrowing a neighbour's brush color.
        left = math.floor(w*index/count)
        right = math.ceil(w*(index+1)/count)
        bang[:,left:x0] = bang[:,x0:x0+1]
        bang[:,x1:right] = bang[:,x1-1:x1]
    return Image.fromarray(np.rint(bang).astype('uint8'))


def add_fringe(g, rig, curtain, mane):
    surf = Surface()
    # Order from the far temple towards the clipped temple. Each tuple is the
    # centreline in XY, half width and tip cut. The curve follows the skull in Z.
    specs = [
        ('RightTemple', [(-.044,1.589),(-.104,1.537),(-.111,1.429),(-.073,1.397)], .0155, .23),
        ('FarFringe', [(-.041,1.600),(-.084,1.562),(-.072,1.480),(-.088,1.449)], .015, -.18),
        ('RightFringe', [(-.026,1.612),(-.078,1.574),(-.069,1.483),(-.057,1.456)], .015, -.18),
        ('ShortFringe', [(-.025,1.614),(-.055,1.571),(-.045,1.507),(-.029,1.484)], .0125, .21),
        ('MiddleFringe', [(-.014,1.618),(-.056,1.568),(-.024,1.486),(-.001,1.462)], .0185, .34),
        ('FineFringe', [(-.017,1.612),(-.031,1.564),(-.015,1.490),(.016,1.470)], .0085, .31),
        ('SweptFringe', [(-.009,1.617),(-.013,1.571),(.021,1.508),(.051,1.477)], .0180, .31),
        ('PinnedSweep', [(-.001,1.619),(.039,1.601),(.046,1.539),(.094,1.468)], .024, .20),
        ('LeftTemple', [(.026,1.604),(.077,1.568),(.113,1.475),(.078,1.414)], .0130, -.19),
    ]
    for idx,(name,path,halfwidth,tilt) in enumerate(specs):
        def point(t, across):
            cx, y = bezier(path,t)
            cx = float(cx); y = float(y)
            # Wide, overlapping roots split into just a few soft tips. The
            # thickness tapers towards both ribbon edges and the cut ends.
            spread = .11+.89*float(smooth(0.,.32,t))
            taper = 1-.975*float(smooth(.64,.998,t))**1.25
            w = halfwidth*spread*taper
            y += tilt*w*across
            x = cx+across*w
            ox,oz,rx,rf,_ = envelope(y)
            s = np.clip((x-ox)/rx,-.985,.985)
            z = oz+rf*math.sqrt(1-s*s)
            arch = (1-across*across)*(.00090+.00032*math.sin(2.8*idx))
            emerge = smooth(1.552,1.515,y)
            surface = emerge*(.0010+arch) - (1-emerge)*.008
            if name == 'LeftTemple':
                surface += .003*float(smooth(.67,.94,t))
            # Darker underside arches towards the forehead at the very tips.
            z += surface - .0018*float(smooth(.83,1.,t))
            return crown_part(np.array([x,y,z]))

        if name == 'PinnedSweep':
            chain = None
        else:
            chain = rig.chain(name, [point(t,0) for t in [.48,.70,.86,.99]], fringe='Temple' not in name)
        previous=None
        for k,t in enumerate(np.linspace(0,1,33)):
            row=[]
            for j,a in enumerate(np.linspace(-1,1,11)):
                p = point(t,a)
                weights = rig.weights(chain,p[1]) if chain else {0:1.}
                row.append(surf.vertex(p, ((idx+.045+.91*j/10)/len(specs), t), weights))
            if previous is not None:
                surf.connect(previous,row)
            previous=row
    material = hair_material(g,'Indigo hair • swept bangs',blend_roots(curtain,mane,surf,len(specs)))
    return surf, surf.primitive(g,material)


def style_hair(g):
    body_materials = g.j['materials']
    for mesh in g.j['meshes']:
        mesh['primitives'] = [p for p in mesh['primitives'] if 'HairBack' not in body_materials[p['material']]['name']]
    node = next(n for n in g.j['nodes'] if n.get('name') == 'Hair001')
    physics = g.j['extensions']['VRMC_springBone']
    physics['springs'] = [s for s in physics['springs'] if
                          not g.j['nodes'][s['joints'][0]['node']]['name'].startswith('HairJoint-')]
    rig = HairRig(g, collision_groups(g))
    mane_texture = painted_fibres('mane')
    mane = hair_material(g,'Indigo hair • softly turned bob',mane_texture)
    curtain, main_p = make_curtain(g,rig,mane)
    bangs, front_p = add_fringe(g,rig,curtain,mane_texture)
    mesh = g.j['meshes'][node['mesh']]
    mesh.update(name='Sofia hair • rounded bob',primitives=[main_p,front_p])
    rig.skin(node)
    add_clip(g, np.asarray(curtain.points+bangs.points))
