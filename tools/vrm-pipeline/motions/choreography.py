"""Sofia's full-body performances: thinking, waving, fidgeting and cheering.

Each performance is a score of splines in seconds. The hips start a move, then the
spine, head, elbow, wrist and fingers follow a few frames apart. Hands travel on
arcs, and a pose that is held keeps breathing and shifting weight.
"""
from math import asin, cos, degrees, isfinite, pi, radians, sin, sqrt

from rig import (FORWARD, IDENTITY, PALM, ZERO, add, blend_quaternions, dot, euler, frame, from_to,
                 inverse, lerp, mul, norm, pose_fk, product, project, rotate, rotation, solve_arm, sub, unit)

SCORES = {'think': 7.2, 'wave': 3.4, 'shy_fidget': 4.4, 'cheer': 3.2}
LOOPING = {'think'}
FPS = 30
SIDES = (('left', 1), ('right', -1))
# From the elbow she leans on to the wrist of the hand that holds it.
CRADLE = (.145, -.012, .110)
FINGERS = ('Index', 'Middle', 'Ring', 'Little')
TAU = 2*pi


def ease(t):
    t = min(1., max(0., t))
    return t*t*t*(10. + t*(6.*t - 15.))


class Spline:
    """A curve through timed keys. Open curves rest at both ends; loops pass through the seam."""

    def __init__(self, *keys, period=None):
        rows = [(t, v if isinstance(v, tuple) else (v,)) for t, v in keys]
        self.scalar = not isinstance(keys[0][1], tuple)
        self.period = period
        if period:
            rows = [(t - period, v) for t, v in rows] + rows + [(t + period, v) for t, v in rows]
        slopes = [mul(rows[0][1], 0.)]
        for (a, x), (b, y), (c, z) in zip(rows, rows[1:], rows[2:]):
            before, after = mul(sub(y, x), 1/(b-a)), mul(sub(z, y), 1/(c-b))
            slopes.append(mul(add(mul(before, c-b), mul(after, b-a)), 1/(c-a)))
        self.rows, self.slopes = rows, slopes + [slopes[0]]

    def __call__(self, t):
        if self.period:
            t %= self.period
        rows, slopes = self.rows, self.slopes
        if t <= rows[0][0]:
            value = rows[0][1]
        elif t >= rows[-1][0]:
            value = rows[-1][1]
        else:
            i = next(i for i in range(len(rows) - 1) if t <= rows[i+1][0])
            (a, x), (b, y) = rows[i:i+2]
            h, s = b - a, (t - a)/(b - a)
            value = add(add(mul(x, (1 + 2*s)*(1-s)**2), mul(y, s*s*(3 - 2*s))),
                        add(mul(slopes[i], h*s*(1-s)**2), mul(slopes[i+1], h*s*s*(s-1))))
        return value[0] if self.scalar else value


class Turn:
    """A spline through orientations, normalized after interpolation."""

    def __init__(self, *keys, period=None):
        aligned = []
        for t, q in keys:
            aligned.append((t, mul(q, -1) if aligned and dot(aligned[-1][1], q) < 0 else q))
        self.curve = Spline(*aligned, period=period)

    def __call__(self, t):
        return unit(self.curve(t))


class Arm:
    """Keys are (seconds, wrist, elbow direction, finger direction, palm direction).

    Points use the model's standing coordinates and travel with the chest. HOME
    stands for the hanging arm of the idle pose.
    """

    def __init__(self, stage, side, keys, *, curl, shoulder, lag=.05, period=None, twist_fade=.45, fist=False):
        self.side, self.sign = side, 1 if side == 'left' else -1
        self.lag, self.curl, self.shoulder, self.twist_fade = lag, curl, shoulder, twist_fade
        self.fist = fist
        wrists, elbows, hands = [], [], []
        for key in keys:
            t, wrist, elbow, hand = (*key[:1], *stage.home[side]) if len(key) == 1 else (
                *key[:3], frame((self.sign, 0, 0), PALM, key[3], key[4]))
            wrists.append((t, wrist))
            elbows.append((t, unit(elbow)))
            hands.append((t, hand))
        self.wrist = Spline(*wrists, period=period)
        self.elbow = Spline(*elbows, period=period)
        self.hand = Turn(*hands, period=period)


def swing(t, start, beats, rate, fade=.86):
    """A run of swings that starts and stops softly while each one loses some energy."""
    local = (t - start)*rate
    if not 0 < local < beats:
        return 0.
    edge = ease(local/.55)*ease((beats - local)/.8)
    return edge*fade**local*sin(TAU*local)


class Stage:
    def __init__(self, parents, rest, idle):
        self.parents, self.rest, self.idle = parents, rest, idle
        self.idle_points, self.idle_rotations = pose_fk(parents, rest, idle)
        points, turns = self.idle_points, self.idle_rotations
        self.home = {side: (points[side+'Hand'], sub(points[side+'LowerArm'], points[side+'UpperArm']),
                            turns[side+'Hand']) for side, _ in SIDES}

    # --- body -------------------------------------------------------------

    def place_body(self, pose, body, t):
        """Distribute one intention over the spine; each link answers a little later."""
        lean, head = body['lean'], body['head']
        sway, drop = body['sway'](t), body['drop'](t)
        hip = body['hips'](t)
        pose['hips'] = euler(*hip)
        # The spine first undoes the tilt of the pelvis, then adds its own line.
        counter = mul(body['hips'](t - .05), -1)
        for bone, share, undo, lag in (('spine', .34, .55, .03), ('chest', .40, .30, .07),
                                       ('upperChest', .26, .15, .11)):
            pose[bone] = euler(*add(mul(lean(t - lag), share), mul(counter, undo)))
        for bone, share, lag in (('neck', .42, .08), ('head', .58, .13)):
            pose[bone] = euler(*mul(head(t - lag), share))
        return (sway, -drop, body['push'](t))

    def stand(self, pose, shift, feet):
        """Keep the toes where they are while the hips travel, tilt or rise on tiptoe."""
        rest, hips = self.rest, pose['hips']
        unturn = inverse(hips)
        legs = []
        for side, sign in SIDES:
            lift, toe_in, knee_in = feet.get(side, (0., 0., 0.))
            toes, foot = rest[side+'Toes'], rest[side+'Foot']
            foot_q = euler(lift, -sign*toe_in)
            ankle = add(toes, rotate(foot_q, sub(foot, toes)))
            # Turning a foot pivots on its heel, below the ankle.
            ankle = add(ankle, sub(foot, add(toes, rotate(euler(0, -sign*toe_in), sub(foot, toes)))))
            legs.append((side, sign, foot_q, ankle, knee_in))

        def line(side, ankle, drop):
            moved = add(rest['hips'], (shift[0], shift[1] - drop, shift[2]))
            return sub(rotate(unturn, sub(ankle, moved)), sub(rest[side+'UpperLeg'], rest['hips']))

        # A tilted pelvis settles until both legs can reach the floor.
        settle = 0.
        for side, _, _, ankle, _ in legs:
            thigh = norm(sub(rest[side+'LowerLeg'], rest[side+'UpperLeg']))
            shin = norm(sub(rest[side+'Foot'], rest[side+'LowerLeg']))
            reach = norm(sub(rest[side+'Foot'], rest[side+'UpperLeg']))
            reach = min(reach, thigh + shin - 1e-6)
            low, high = 0., .08
            if norm(line(side, ankle, 0.)) > reach:
                for _ in range(40):
                    middle = (low + high)/2
                    low, high = (middle, high) if norm(line(side, ankle, middle)) > reach else (low, middle)
                settle = max(settle, high)
        for side, sign, foot_q, ankle, knee_in in legs:
            upper, lower, foot = (side + b for b in ('UpperLeg', 'LowerLeg', 'Foot'))
            thigh, shin = sub(rest[lower], rest[upper]), sub(rest[foot], rest[lower])
            rest_line, target = add(thigh, shin), line(side, ankle, settle)
            turn = from_to(rest_line, target)
            axis, dist = unit(target), min(norm(target), norm(thigh) + norm(shin) - 1e-7)
            pole = rotate(turn, unit(project(thigh, unit(rest_line))))
            pole = rotate(rotation(axis, sign*radians(knee_in)), pole)
            along = (norm(thigh)**2 - norm(shin)**2 + dist**2)/(2*dist)
            knee = add(mul(axis, along), mul(unit(project(pole, axis)), sqrt(max(0., norm(thigh)**2 - along**2))))
            thigh_q = product(from_to(rotate(turn, thigh), knee), turn)
            shin_rest = rotate(thigh_q, shin)
            shin_q = product(from_to(shin_rest, sub(mul(axis, dist), knee)), thigh_q)
            pose[upper] = thigh_q
            pose[lower] = product(inverse(thigh_q), shin_q)
            pose[foot] = product(inverse(product(hips, shin_q)), foot_q)
            toe_in = euler(0, -sign*feet.get(side, (0., 0., 0.))[1])
            pose[side+'Toes'] = product(inverse(foot_q), toe_in)
        return add(rest['hips'], (shift[0], shift[1] - settle, shift[2]))

    # --- arms -------------------------------------------------------------

    def place_arm(self, pose, arm, t, tail, *, wrist=None, hand=None, elbow=None, steady=0., follow_head=0.):
        side, sign, rest = arm.side, arm.sign, self.rest
        points, turns = pose_fk(self.parents, rest, pose)
        shoulder_q = euler(*arm.shoulder(t))
        target = arm.wrist(t) if wrist is None else wrist
        hand_q = arm.hand(t - arm.lag) if hand is None else hand
        chest, chest_q = points['upperChest'], turns['upperChest']
        local = sub(target, rest['upperChest'])
        if follow_head:
            # A hand resting on the chin rides along with the head.
            carried = add(points['head'], rotate(turns['head'], sub(target, rest['head'])))
            local = lerp(local, rotate(inverse(chest_q), sub(carried, chest)), follow_head)
            relative = product(inverse(chest_q), turns['head'])
            hand_q = product(blend_quaternions(IDENTITY, relative, follow_head), hand_q)
        clavicle = sub(rest[side+'Shoulder'], rest['upperChest'])
        joint = add(clavicle, rotate(shoulder_q, sub(rest[side+'UpperArm'], rest[side+'Shoulder'])))
        pose[side+'Shoulder'] = shoulder_q
        solve_arm(rest, pose, side, shoulder_q, sub(local, joint),
                  arm.elbow(t - .02) if elbow is None else lerp(arm.elbow(t), unit(sub(sub(elbow, rest['upperChest']), joint)), steady), hand_q)
        if tail is not None:
            # The hanging arm carries no forearm twist. Let go of that offset as it leaves.
            homed = {}
            home = self.home[side]
            solve_arm(rest, homed, side, IDENTITY, sub(home[0], rest[side+'UpperArm']), home[1], home[2])
            loose = (1 - ease(t/arm.twist_fade)) + ease((t - tail + arm.twist_fade)/arm.twist_fade)
            for bone, solved in homed.items():
                offset = product(inverse(solved), self.idle[bone])
                pose[bone] = product(pose[bone], blend_quaternions(IDENTITY, offset, min(1., loose)))
        self.place_fingers(pose, arm, t)

    def place_fingers(self, pose, arm, t):
        """Fingers unfold from the index outwards and trail behind the wrist."""
        side, sign = arm.side, arm.sign
        for order, digit in enumerate(FINGERS):
            grip, spread, weight = arm.curl(t - .06 - .022*order, digit)
            for joint, bend in zip(('Proximal', 'Intermediate', 'Distal'), (80, 96, 58) if arm.fist else (58, 70, 39)):
                bone = side + digit + joint
                yaw = -sign*spread*(8, 3, -3, -9)[order] if joint == 'Proximal' else 0.
                pose[bone] = blend_quaternions(self.idle[bone], euler(0, yaw, -sign*bend*grip), weight)
        grip, spread, weight = arm.curl(t - .05, 'Thumb')
        bone = side + 'ThumbProximal'
        bent = euler(13*grip - 3*spread, sign*(19*grip - 5*spread), -sign*(21*grip + 3*spread))
        if arm.fist:
            # The thumb locks across the curled fingers.
            bent = euler(0, sign*30*grip, -sign*44*grip)
            pose[side+'ThumbDistal'] = blend_quaternions(IDENTITY, euler(0, sign*62*grip, 0), weight)
        pose[bone] = blend_quaternions(self.idle[bone], bent, weight)

    # --- scores -----------------------------------------------------------

    def wave(self):
        """She dips, throws the hand up from the elbow and waves with her whole side."""
        swings = lambda t: swing(t, .70, 3.5, 2.05, .88)
        present = Spline((0, 0.), (.16, 0.), (.80, 1.), (2.35, 1.), (3.05, 0.), (3.2, 0.))
        body = {
            'sway': Spline((0, 0.), (.22, -.007), (.72, .020), (1.5, .016), (2.3, .019), (3.0, -.002), (3.25, 0.)),
            'drop': Spline((0, 0.), (.22, .014), (.60, .001), (.92, .005), (1.2, .001), (1.45, .005), (1.7, .002),
                           (2.4, .002), (2.8, .008), (3.25, 0.)),
            'push': Spline((0, 0.), (.25, -.004), (.8, .006), (2.3, .005), (3.2, 0.)),
            'hips': Spline((0, ZERO), (.24, (1., -1.5, -1.2)), (.75, (0., 3.2, 3.2)), (1.5, (0., 2.2, 2.6)),
                           (2.3, (0., 3., 3.)), (3.0, (.5, -.5, -.3)), (3.25, ZERO)),
            'lean': Spline((0, ZERO), (.24, (3.2, 1.5, 1.2)), (.72, (-2.8, -4.5, -5.6)), (1.4, (-1.6, -3., -4.2)),
                           (2.2, (-2., -4., -5.)), (2.85, (2., .8, .6)), (3.2, ZERO)),
            'head': Spline((0, ZERO), (.22, (4., -2., -2.)), (.68, (-3.5, 2.5, 7.)), (1.25, (-1., 1., 4.)),
                           (1.85, (-2.6, 3., 7.5)), (2.35, (0., 1., 4.5)), (2.8, (3.6, -1., -1.2)), (3.2, ZERO)),
        }

        def right_curl(t, digit):
            open_hand = present(t)
            beat = swings(t - .05)
            bend = {'Thumb': .12, 'Index': .05, 'Middle': .07, 'Ring': .11, 'Little': .15}[digit]
            return bend + .09*beat + .34*(1 - open_hand), .9*open_hand, ease(t/.30)*(1 - ease((t - 2.55)/.55))

        down, up, viewer = (-.22, -.95, .15), (-.20, 1., -.05), (.10, .06, 1.)
        elbow = (-.162, -.160, .075)
        right = Arm(self, 'right', [
            (0,),
            (.20, (-.250, .818, .034), (-.36, -.95, -.10), (-.26, -.95, .02), (.92, -.25, .20)),
            (.46, (-.330, 1.015, .130), (-.70, -.66, .12), (-.52, -.72, .44), (.40, -.55, .72)),
            (.66, (-.335, 1.235, .165), elbow, (-.62, .52, .45), (.20, -.42, .88)),
            (.84, (-.318, 1.295, .140), elbow, up, viewer),
            (2.28, (-.318, 1.290, .140), elbow, up, viewer),
            (2.50, (-.318, 1.245, .165), (-.18, -.17, .05), (-.36, .86, .26), (.22, -.20, .95)),
            (2.76, (-.318, .985, .130), (-.50, -.82, .02), (-.42, -.30, .80), (.50, -.78, .20)),
            (3.00, (-.246, .806, .050), (-.36, -.95, -.02), down, (.95, -.25, .12)),
            (3.22,),
        ], curl=right_curl, shoulder=Spline((0, ZERO), (.2, (0., 2., 2.5)), (.7, (0., 3., -9.)), (1.5, (0., 2., -6.5)),
                                            (2.3, (0., 2.5, -7.5)), (2.85, (0., 0., 2.)), (3.2, ZERO)), lag=.045)
        left = Arm(self, 'left', [
            (0,),
            (.28, (.232, .806, .062), (.40, -.95, -.08), (.28, -.95, .16), (-.94, -.26, .08)),
            (.85, (.262, .818, .018), (.50, -.90, -.20), (.48, -.87, .02), (-.82, -.46, .16)),
            (1.6, (.250, .812, .034), (.46, -.92, -.14), (.40, -.90, .06), (-.86, -.42, .12)),
            (2.3, (.262, .816, .022), (.50, -.90, -.18), (.46, -.88, .02), (-.82, -.46, .14)),
            (2.85, (.234, .806, .058), (.38, -.95, -.04), (.28, -.95, .16), (-.94, -.28, .06)),
            (3.22,),
        ], curl=lambda t, digit: (.14, .35, ease(t/.6)*(1 - ease((t - 2.5)/.6))),
            shoulder=Spline((0, ZERO), (.7, (0., 0., -2.6)), (2.3, (0., 0., -2.)), (3.1, ZERO)), lag=.09)

        pivot = add(self.rest['rightUpperArm'], (-.162, -.166, .064))
        steady = lambda t: ease((t - .55)/.25)*(1 - ease((t - 2.25)/.25))

        def arms(pose, t, duration):
            beat, late = swings(t), swings(t - .065)
            wrist = arm_swing(right.wrist(t), pivot,
                              -19.*beat )
            hand = product(rotation(FORWARD, radians(-11.*late)), product(
                rotation(FORWARD, radians(-13.*beat)), right.hand(t - right.lag)))
            self.place_arm(pose, right, t, duration, wrist=wrist, hand=hand, elbow=pivot, steady=steady(t))
            self.place_arm(pose, left, t, duration)

        def accent(pose, t):
            # Every swing ripples down to the ribs and is answered by the head.
            pose['chest'] = product(pose['chest'], euler(0, 0, 1.1*swings(t - .03)))
            pose['head'] = product(pose['head'], euler(0, 0, -1.5*swings(t - .12)))
        return body, arms, accent, lambda t: {}

    def cheer(self):
        """A deep wind-up, a leap onto tiptoe and two happy pumps of the fist."""
        body = {
            'sway': Spline((0, 0.), (.34, -.010), (.66, .012), (1.10, -.004), (1.40, .012), (1.8, .004), (2.2, .010),
                           (2.75, 0.), (3.1, 0.)),
            'drop': Spline((0, 0.), (.14, .008), (.38, .052), (.56, .004), (.68, -.030), (.98, .022), (1.24, -.024),
                           (1.54, .016), (1.80, -.012), (2.10, .004), (2.46, .015), (2.80, .001), (3.1, 0.)),
            'push': Spline((0, 0.), (.38, -.014), (.68, .006), (1.0, -.005), (1.24, .005), (1.8, .003), (2.6, 0.), (3.1, 0.)),
            'hips': Spline((0, ZERO), (.36, (5., -3., -1.5)), (.68, (-2., 4., 2.6)), (1.0, (2.5, 1., 0.)),
                           (1.25, (-1.5, 4., 2.4)), (1.55, (1.8, 1.5, .6)), (1.82, (-1., 3., 1.8)), (2.4, (1.2, .4, .2)), (3.0, ZERO)),
            'lean': Spline((0, ZERO), (.36, (11., 3., 1.5)), (.68, (-9., -7., 7.)), (1.0, (3.5, -2., 3.)),
                           (1.25, (-6.5, -6., 6.)), (1.55, (2.5, -2.5, 3.)), (1.82, (-4.5, -4., 4.6)), (2.4, (3.4, 0., .6)), (3.0, ZERO)),
            'head': Spline((0, ZERO), (.32, (10., 2., -1.)), (.68, (-13., 4., -7.5)), (1.0, (2., 1., -3.)),
                           (1.25, (-9.5, 2., -8.5)), (1.55, (2., 1., -2.)), (1.82, (-7., 3., -7.)), (2.45, (4.5, 0., 0.)), (3.0, ZERO)),
        }
        pump = Spline((0, 0.), (.52, 0.), (.72, 0.), (1.00, 1.), (1.26, 0.), (1.56, .75), (1.84, 0.), (2.1, 0.))
        tiptoe = Spline((0, 0.), (.48, 0.), (.68, 17.), (.94, 1.5), (1.06, 1.), (1.24, 14.), (1.48, 1.5), (1.58, 1.), (1.80, 8.5),
                        (2.06, 0.), (3.2, 0.))

        def fist(t, digit):
            # The hand closes on the way to the chest, squeezes at the top and opens on the way down.
            hold = ease((t - .04)/.28)*(1 - ease((t - 2.15)/.55))
            grip = {'Thumb': .9, 'Index': .91, 'Middle': .97, 'Ring': 1., 'Little': 1.}[digit]
            return grip - .08*pump(t), 0., hold

        tucked, tucked_palm = (.22, .95, .14), (.62, .10, -.75)
        right = Arm(self, 'right', [
            (0,),
            (.16, (-.222, .860, .090), (-.34, -.95, -.10), (-.06, -.80, .58), (.94, -.20, .16)),
            (.40, (-.128, 1.105, .192), (-.62, -1., -.18), tucked, tucked_palm),
            (.54, (-.205, 1.300, .205), (-.95, -.60, .22), (.04, .98, .22), (.70, .10, -.62)),
            (.70, (-.212, 1.655, .060), (-1., -.25, .34), (.12, .98, .05), (.80, .02, -.50)),
            (.80, (-.222, 1.640, .050), (-1., -.28, .34), (.10, .98, .08), (.80, .02, -.50)),
            (1.84, (-.222, 1.636, .052), (-1., -.28, .34), (.10, .98, .08), (.80, .02, -.50)),
            (2.02, (-.228, 1.560, .100), (-1., -.40, .30), (.02, .97, .18), (.74, .06, -.60)),
            (2.28, (-.285, 1.230, .205), (-.92, -.75, .12), (-.22, .70, .62), (.60, -.30, -.20)),
            (2.56, (-.276, .930, .128), (-.52, -.92, .0), (-.32, -.68, .60), (.80, -.52, .05)),
            (2.86, (-.220, .805, .046), (-.33, -.95, -.03), (-.26, -.95, .16), (.94, -.30, .05)),
            (3.06,),
        ], curl=fist, fist=True, shoulder=Spline((0, ZERO), (.36, (0., -3., 2.5)), (.68, (-4., 5., -15.)), (1.0, (-2., 4., -9.)),
                                      (1.25, (-4., 5., -14.)), (1.55, (-2., 4., -9.)), (1.82, (-4., 5., -13.)), (2.5, (0., 0., 2.5)), (3.0, ZERO)), lag=.035)
        left = Arm(self, 'left', [
            (0,),
            (.20, (.222, .868, .098), (.36, -.95, -.10), (.06, -.78, .60), (-.94, -.20, .16)),
            (.44, (.122, 1.112, .192), (.66, -1., -.18), (-.22, .95, .14), (-.62, .10, -.75)),
            (.70, (.142, 1.108, .176), (.82, -1., -.34), (-.16, .95, .22), (-.66, .12, -.70)),
            (1.02, (.120, 1.146, .196), (.72, -1., -.20), (-.24, .95, .12), (-.62, .10, -.75)),
            (1.28, (.142, 1.104, .178), (.82, -1., -.34), (-.16, .95, .22), (-.66, .12, -.70)),
            (1.58, (.124, 1.138, .194), (.74, -1., -.22), (-.22, .95, .12), (-.62, .10, -.75)),
            (1.88, (.142, 1.110, .180), (.80, -1., -.30), (-.16, .95, .22), (-.66, .12, -.70)),
            (2.16, (.170, 1.085, .180), (.72, -1., -.20), (-.06, .90, .38), (-.72, .05, -.60)),
            (2.48, (.250, .905, .130), (.50, -.95, -.02), (.22, -.62, .70), (-.86, -.45, .05)),
            (2.80, (.222, .806, .050), (.34, -.95, -.03), (.26, -.95, .16), (-.94, -.30, .05)),
            (3.02,),
        ], curl=fist, fist=True, shoulder=Spline((0, ZERO), (.36, (0., 3., -1.5)), (.68, (0., -4., 5.)), (1.0, (0., 0., 2.)), (1.25, (0., -4., 5.)),
                                      (1.55, (0., 0., 2.)), (1.82, (0., -3., 4.)), (2.5, (0., 0., -2.5)), (3.0, ZERO)), lag=.035)

        def arms(pose, t, duration):
            # The pull bends the elbow outwards and brings the fist down beside the temple.
            wrist = add(right.wrist(t), mul((-.030, -.145, .050), pump(t - .02)))
            self.place_arm(pose, right, t, duration, wrist=wrist)
            self.place_arm(pose, left, t, duration)
        return body, arms, lambda pose, t: None, lambda t: {
            'left': (max(0., tiptoe(t)), 0., 0.), 'right': (max(0., tiptoe(t - .02)), 0., 0.)}

    def shy_fidget(self):
        """Fingertips meet, she twists on the spot, steals a glance and ducks again."""
        body = {
            'sway': Spline((0, 0.), (.55, -.006), (1.15, .015), (1.85, -.015), (2.50, .012), (3.10, -.008), (3.7, .002), (4.2, 0.)),
            'drop': Spline((0, 0.), (.6, .008), (1.15, .011), (1.5, .007), (1.85, .011), (2.45, .004), (2.95, .011), (3.5, .005), (4.1, 0.)),
            'push': Spline((0, 0.), (.7, -.008), (2.4, -.003), (3.0, -.009), (4.1, 0.)),
            'hips': Spline((0, ZERO), (.55, (.5, -2., -.8)), (1.15, (1., 6., 2.2)), (1.85, (1., -6., -2.2)), (2.50, (.4, 4.5, 1.6)),
                           (3.10, (.8, -3., -1.)), (3.7, (.2, .6, .2)), (4.2, ZERO)),
            'lean': Spline((0, ZERO), (.6, (5., 1., .5)), (1.2, (6., -2.5, -2.)), (1.9, (6., 3., 2.2)), (2.5, (2.2, -2., -1.8)),
                           (3.05, (6.2, 1.5, 1.2)), (3.6, (2.5, 0., 0.)), (4.15, ZERO)),
            'head': Spline((0, ZERO), (.50, (9., 4., 1.5)), (.95, (14., 8., -4.)), (1.60, (12.5, 5., -5.5)), (2.0, (12., 2., -3.)),
                           (2.42, (-1.5, -3.5, 6.)), (2.72, (-.5, -3., 6.5)), (3.02, (13., 5., -2.)), (3.4, (9., 4., -1.5)), (4.1, ZERO)),
        }
        # The fingertips part and meet again in uneven little taps.
        gap = Spline((0, .014), (.95, .012), (1.10, 0.), (1.32, .015), (1.50, 0.), (1.70, .013), (1.88, 0.), (2.15, .004),
                     (2.45, .010), (2.80, 0.), (2.98, .014), (3.14, 0.), (3.4, .010), (4.4, .014))
        hold = lambda t, start, end: ease((t - start)/.45)*(1 - ease((t - end)/.55))

        def curl_for(first):
            def curl(t, digit):
                tap = .10*(1 - min(1., gap(t)/.015))
                grip = {'Thumb': .45, 'Index': .16 + tap, 'Middle': .74, 'Ring': .86, 'Little': .92}[digit]
                return grip, 0., hold(t, .18 if first else .30, 3.42 if first else 3.34)
            return curl

        def keys(sign, late):
            point, palm = (-sign*.90, .22, .36), (-sign*.25, -.62, -.74)
            elbow = (sign*.95, -1., -.12)
            return [
                (0,),
                (.28 + late, (sign*.236, .850, .110), (sign*.50, -.95, -.08), (sign*.02, -.80, .60), (-sign*.95, -.18, .10)),
                (.58 + late, (sign*.186, 1.000, .205), (sign*.85, -1., -.10), (-sign*.45, -.22, .86), (-sign*.80, -.45, -.30)),
                (.84 + late, (sign*.122, 1.088, .212), elbow, point, palm),
                (1.60, (sign*.122, 1.082, .214), elbow, point, palm),
                (2.45, (sign*.122, 1.106, .212), elbow, (-sign*.88, .30, .36), palm),
                (3.02, (sign*.122, 1.080, .212), elbow, point, palm),
                (3.36 - late/2, (sign*.134, 1.060, .214), elbow, (-sign*.80, .05, .58), (-sign*.45, -.60, -.60)),
                (3.66 - late/2, (sign*.226, .905, .152), (sign*.62, -.95, -.02), (-sign*.02, -.62, .78), (-sign*.90, -.34, .0)),
                (3.98, (sign*.228, .808, .060), (sign*.36, -.95, -.02), (sign*.22, -.95, .20), (-sign*.95, -.28, .04)),
                (4.22,),
            ]

        def tense(sign):
            return Spline((0, ZERO), (.55, (0., -sign*4., sign*5.)), (1.2, (0., -sign*5., sign*6.)), (1.9, (0., -sign*5., sign*4.6)),
                          (2.45, (0., -sign*3., sign*7.)), (3.0, (0., -sign*5., sign*5.)), (3.7, (0., 0., -sign*1.5)), (4.2, ZERO))
        left = Arm(self, 'left', keys(1, 0.), curl=curl_for(True), shoulder=tense(1))
        right = Arm(self, 'right', keys(-1, .10), curl=curl_for(False), shoulder=tense(-1))
        knees = Spline((0, 0.), (.8, 1.), (1.2, 1.), (2.7, 1.), (3.1, 1.), (4.0, 0.), (4.4, 0.))

        def arms(pose, t, duration):
            # The joined hands swing against the twist of the hips.
            together = hold(t, .55, 3.2)
            drift = -.010*together*sin(TAU*(t - .95)/1.36)
            for arm in (left, right):
                offset = (drift + arm.sign*gap(t)*together, .004*together*sin(TAU*t/.9), 0.)
                self.place_arm(pose, arm, t, duration, wrist=add(arm.wrist(t), offset))
        return body, arms, lambda pose, t: None, lambda t: {
            'left': (0., 5.*knees(t), 16.*knees(t)), 'right': (0., 9.*knees(t), 22.*knees(t))}

    def think(self):
        """Chin in hand, the elbow held, she turns a thought over from one hip to the other."""
        T = SCORES['think']
        loop = lambda *keys: Spline(*keys, period=T)
        body = {
            'sway': loop((.0, .013), (1.6, .017), (3.4, -.009), (5.0, -.013), (6.3, .006)),
            'drop': loop((.0, .004), (1.8, .006), (2.6, .008), (3.6, .004), (5.4, .006), (6.4, .003)),
            'push': loop((.0, .0), (2.4, .003), (5.2, -.002)),
            'hips': loop((.0, (0., -3., 2.2)), (1.7, (.4, -3.6, 2.8)), (3.5, (0., .8, -1.4)), (5.1, (.4, 1.4, -2.)), (6.3, (0., -1.4, 1.))),
            'lean': loop((.0, (1.6, 2., -2.4)), (1.5, (2.6, 2.6, -3.)), (3.3, (.4, -.8, 1.2)), (4.9, (1.8, -1.4, 1.8)), (6.2, (.2, 1., -1.2))),
            'head': loop((.0, (2., -5., -5.)), (1.1, (3.4, -6.5, -7.5)), (2.3, (2.6, -5., -6.6)), (3.2, (-4.2, 3.5, -2.)),
                         (4.3, (-5., 5.5, -.6)), (5.1, (-1.5, 2., -3.4)), (5.7, (4.6, -2.4, -5.8)), (6.4, (2.4, -4., -4.2))),
        }
        # Three light taps while she looks for the word, then two when it is nearly there.
        tap = loop((.0, 0.), (1.30, 0.), (1.46, 1.), (1.62, 0.), (1.78, .9), (1.94, 0.), (2.12, .75), (2.32, 0.), (4.5, 0.),
                   (4.66, 1.), (4.84, 0.), (5.02, .7), (5.22, 0.), (6.4, 0.))
        breath = lambda t: sin(TAU*t/(T/2))

        def chin(t, digit):
            lifted = .26*max(0., tap(t))
            idle_roll = .035*sin(TAU*t/T + {'Thumb': 0, 'Index': .4, 'Middle': .9, 'Ring': 1.5, 'Little': 2.1}[digit])
            grip = {'Thumb': .30, 'Index': .20 - lifted, 'Middle': .86, 'Ring': .93, 'Little': .96}[digit]
            return grip + idle_roll, 0., 1.

        def support(t, digit):
            stroke = .06*sin(TAU*t/(T/2) - {'Thumb': 0, 'Index': 0, 'Middle': .5, 'Ring': 1., 'Little': 1.5}[digit])
            return {'Thumb': .30, 'Index': .36, 'Middle': .40, 'Ring': .44, 'Little': .48}[digit] + stroke, .1, 1.

        right = Arm(self, 'right', [
            (0., (-.068, 1.240, .166), (-0.52, -1., 1.00), (.40, .86, -.33), (.62, -.22, -.72)),
            (1.8, (-.067, 1.237, .166), (-0.48, -1., 1.00), (.40, .86, -.33), (.62, -.22, -.72)),
            (3.8, (-.070, 1.242, .166), (-0.58, -1., 1.00), (.38, .87, -.33), (.64, -.22, -.70)),
            (5.6, (-.068, 1.238, .166), (-0.52, -1., 1.00), (.40, .86, -.33), (.62, -.22, -.72)),
        ], curl=chin, shoulder=loop((0., (0., 5., -4.)), (1.8, (0., 5.5, -3.2)), (3.6, (0., 4.6, -5.)), (5.4, (0., 5., -3.6))), period=T)
        # The palm faces the elbow it holds. Turned up like a tray, it would need more forearm
        # twist than the sleeve can take: the rig has no twist bones, so the elbow would cave in.
        left = Arm(self, 'left', [
            (0., (-.060, 1.000, .190), (1., .70, -.40), (-1., .05, -.05), (-.10, .40, -.90)),
            (3.6, (-.062, 1.003, .190), (1., .70, -.40), (-1., .07, -.05), (-.10, .40, -.90)),
        ], curl=support, shoulder=loop((0., (0., -0., 10.50)), (1.8, (0., -0., 11.40)), (3.6, (0., -0., 10.20)), (5.4, (0., -0., 11.20))), period=T)

        def arms(pose, t, duration):
            self.place_arm(pose, right, t, None, follow_head=.85)
            points, turns = pose_fk(self.parents, self.rest, pose)
            held = sub(points['rightLowerArm'], points['upperChest'])
            held = add(rotate(inverse(turns['upperChest']), held), self.rest['upperChest'])
            self.place_arm(pose, left, t, None, wrist=add(held, CRADLE))

        def accent(pose, t):
            pose['chest'] = product(pose['chest'], euler(-.7*breath(t)))
            pose['upperChest'] = product(pose['upperChest'], euler(-.4*breath(t - .1)))
        return body, arms, accent, lambda t: {}

    # --- output -----------------------------------------------------------

    def bake(self, name, count):
        body, arms, accent, feet = getattr(self, name)()
        duration = SCORES[name]
        frames, hips = [], []
        for i in range(count + 1):
            t = i/count*duration
            pose = dict(self.idle)
            shift = self.place_body(pose, body, t)
            accent(pose, t)
            hips.append(self.stand(pose, shift, feet(t)))
            arms(pose, t, duration)
            frames.append(pose)
        if name in LOOPING:
            frames[-1], hips[-1] = frames[0], hips[0]
        else:
            home = {bone: self.idle.get(bone, IDENTITY) for bone in frames[0]}
            for end in (0, -1):
                for bone, q in home.items():
                    if abs(dot(frames[end][bone], q)) < 1 - 1e-6:
                        raise ValueError(f'{name}: {bone} does not settle into idle')
                frames[end], hips[end] = home, self.rest['hips']
        self.verify(name, frames, hips)
        return frames, hips

    def verify(self, name, frames, hips):
        def check(ok, why):
            if not ok:
                raise ValueError(f'{name}: {why}')

        limit = cos(radians(24)/2)
        for bone in frames[0]:
            turns = [f[bone] for f in frames]
            check(all(isfinite(norm(q)) and abs(norm(q) - 1) < 1e-5 for q in turns), bone + ' unit rotations')
            worst = min(range(len(turns) - 1), key=lambda i: abs(dot(turns[i], turns[i+1])))
            check(abs(dot(turns[worst], turns[worst+1])) >= limit,
                  f'{bone} turns more than 24 degrees in one frame at {worst/FPS:.2f} s')
        world = []
        for pose, root in zip(frames, hips):
            points, turns = pose_fk(self.parents, self.rest, pose)
            offset = sub(root, self.rest['hips'])
            world.append(({bone: add(p, offset) for bone, p in points.items()}, turns))
        points = [p for p, _ in world]
        # Only the shy pose turns her toes inwards, pivoting on the heels.
        for p in points:
            for side, _ in SIDES:
                drift = sub(p[side+'Toes'], self.rest[side+'Toes'])
                check(abs(drift[1]) < .0012 and norm(drift) < (.018 if name == 'shy_fidget' else .0012), side + ' toes slide')

        # A living pose never freezes: within any third of a second something visible moves.
        window = round(FPS/3)
        for i in range(window, len(points) - window):
            moved = max(norm(sub(points[i][b], points[i-window//2][b])) + norm(sub(points[i+window//2][b], points[i][b]))
                        for b in ('head', 'leftHand', 'rightHand', 'rightIndexDistal', 'hips'))
            check(moved > .0012, f'freezes at {i/FPS:.2f} s')

        at = lambda seconds: world[round(seconds*FPS)]
        pitch = lambda turns: degrees(asin(-rotate(turns['head'], FORWARD)[1]))
        if name == 'wave':
            for seconds in (.95, 1.5, 2.1):
                p, q = at(seconds)
                check(p['rightMiddleDistal'][1] > p['rightEye'][1], 'raised hand')
                check(rotate(q['rightHand'], PALM)[2] > .75, 'palm faces viewer')
                check(p['rightLowerArm'][1] < p['rightUpperArm'][1], 'waves from a lowered elbow')
            lateral = [p['rightMiddleDistal'][0] - p['rightLowerArm'][0] for p in points[round(.8*FPS):round(2.4*FPS)]]
            turns = sum((b - a)*(c - b) < 0 for a, b, c in zip(lateral, lateral[1:], lateral[2:]))
            check(turns >= 5, 'waves back and forth')
        elif name == 'cheer':
            crouch, leap = at(.38)[0], at(.70)[0]
            check(crouch['hips'][1] < self.rest['hips'][1] - .035, 'knees bend before the fist rises')
            check(crouch['rightHand'][1] < crouch['neck'][1], 'fist loads at the chest')
            check(leap['hips'][1] > self.rest['hips'][1] + .015, 'rises on tiptoe')
            for seconds in (.75, 1.28, 1.86):
                p = at(seconds)[0]
                check(p['rightHand'][1] > p['head'][1] + .20, 'right fist overhead')
                check(p['leftHand'][1] < p['neck'][1], 'left fist at chest')
        elif name == 'shy_fidget':
            for seconds in (1.12, 1.52, 1.9, 3.16):
                p, q = at(seconds)
                check(norm(sub(p['leftIndexDistal'], p['rightIndexDistal'])) < .06, 'fingertips meet')
                check(p['spine'][1] < p['leftHand'][1] < p['upperChest'][1], 'hands in front of the waist')
                check(pitch(q) > 8, 'looks down')
            check(pitch(at(2.62)[1]) < 5, 'steals a glance')
        elif name == 'think':
            for p in points[::6]:
                tip = p['rightIndexDistal']
                check(p['rightLowerArm'][1] < p['rightHand'][1] < tip[1] < p['rightEye'][1], 'hand at chin')
                check(tip[2] > p['rightEye'][2] and abs(tip[0] - p['rightEye'][0]) < .05, 'finger in front of the jaw')
                upper = sub(p['rightLowerArm'], p['rightUpperArm'])
                check(-upper[1] > .6*norm(upper), 'thinking elbow stays lowered')


def arm_swing(wrist, elbow, angle):
    """Swing the forearm about the elbow in the plane facing the viewer."""
    return add(elbow, rotate(rotation(FORWARD, radians(angle)), sub(wrist, elbow)))
