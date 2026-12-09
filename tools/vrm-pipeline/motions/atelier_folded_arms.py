"""Wrist and elbow targets for Sofia's fitted sleeves and raised collar."""
from rig import PALM, add, frame, mul


def folded_arm(name, side, sign, t, arm, target, pole, hand_q):
    if name == 'crossed_arms':
        # The lower arm tucks behind the top wrist. The arms cross below
        # the chin, with the fingers following the opposite embroidered cuff.
        if side == 'left':
            offset = (.060, .115, .113)
            pole = (1., .442, .157)
            fingers = (-1., .177, -.015)
        else:
            offset = (.020, .150, .370)
            pole = (-1., .338, .374)
            fingers = (1., .288, -.197)
        hand_q = frame((sign, 0., 0.), PALM, fingers, (-.14*sign, -.25, -.96))
    elif name == 'think' and side == 'right':
        # The knuckles approach the chin from beside the ribbon; keep the
        # little finger above the bow while the index remains near the cheek.
        offset = (sign * .025, .09, .045)
        pole = (sign * 1.25, -.49, .40)
    elif name == 'think':
        # The other forearm folds in front of the waist below the lifted hand.
        offset = (sign * .065, .19, .092)
        pole = (sign, .40, .18)
    else:
        return target, pole, hand_q
    return add(target, mul(offset, arm)), pole, hand_q
