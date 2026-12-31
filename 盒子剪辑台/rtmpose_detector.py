"""
RTMPose+HumanArt动漫图片关键点检测 + 关节角度 + 视角/身体轴非API识别
基于rtmlib库，使用HumanArt训练的YOLOX检测器(支持卡通角色) + RTMPose-m姿态估计器
复用dwpose_detector.py中的所有角度计算、视角估计、身体轴估计等后续处理逻辑
"""
import sys, json, base64, io, math
import numpy as np
from PIL import Image

# 从dwpose_detector.py导入所有辅助函数
from dwpose_detector import (
    COCO_KEYPOINTS,
    angle_between,
    estimate_view_angle,
    estimate_body_axis,
    estimate_camera_pose_pnp,
    calc_joint_angles_3d,
    six_step_keypoint_correction,
)

# RTMPose模型全局缓存（避免重复加载）
_rtmpose_body = None

def get_rtmpose_body():
    """获取或初始化RTMPose+HumanArt Body模型（全局单例）"""
    global _rtmpose_body
    if _rtmpose_body is None:
        import io, contextlib
        from rtmlib import Body
        # 抑制rtmlib模型加载时的stdout输出（否则会污染JSON输出）
        with contextlib.redirect_stdout(io.StringIO()):
            _rtmpose_body = Body(
                det='https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/yolox_m_8xb8-300e_humanart-c2c7a14a.zip',
                det_input_size=(640, 640),
                pose='https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip',
                pose_input_size=(192, 256),
                backend='onnxruntime',
                device='cpu'
            )
        print('[RTMPose] 模型初始化完成（HumanArt检测器+RTMPose-m）', file=sys.stderr)
    return _rtmpose_body

def detect_pose(image_input):
    """
    RTMPose关键点检测 + 关节角度计算
    输出格式与dwpose_detector.detect_pose完全兼容
    """
    # 解析输入图片
    if isinstance(image_input, str) and image_input.startswith('data:'):
        img = Image.open(io.BytesIO(base64.b64decode(image_input.split(',', 1)[1]))).convert('RGB')
    elif isinstance(image_input, str):
        img = Image.open(image_input).convert('RGB')
    elif isinstance(image_input, bytes):
        img = Image.open(io.BytesIO(image_input)).convert('RGB')
    else:
        raise ValueError(f'不支持的输入类型: {type(image_input)}')

    ia = np.array(img)
    h, w = ia.shape[:2]

    # RTMPose推理（HumanArt检测器 + RTMPose-m姿态估计器）
    body = get_rtmpose_body()
    import io, contextlib
    with contextlib.redirect_stdout(io.StringIO()):
        keypoints, scores = body(ia)

    if keypoints is None or len(keypoints) == 0:
        return {'success': False, 'error': 'RTMPose姿态估计失败', 'keypoint_count': 0}

    # 取第一个人的关键点（rtmlib返回格式: (N, 17, 2) 和 (N, 17)）
    kps_arr = np.array(keypoints)
    scs_arr = np.array(scores)
    if len(kps_arr.shape) == 3:
        kps_arr = kps_arr[0]  # 取第一个人
        scs_arr = scs_arr[0]

    # 转换为与 DWPose 兼容的格式
    # 【第13轮更正】RTMPose 与 DWPose 的输出都是 COCO 语义：left = 人物自己的左。
    #   原注释称「DWPose 使用观察者视角（left=画面左侧）」不成立，并以该前提做了
    #   无条件左右交换。实测见 dwpose_detector.py 同一处的说明：交换会让正面人物
    #   左右翻转、背面人物不受影响（背面时两种语义恰好一致）。此处已删除交换。
    kps_raw = {}
    confs_raw = {}
    for i in range(17):
        kp = kps_arr[i]
        score = float(scs_arr[i])
        if 0 <= kp[0] <= w and 0 <= kp[1] <= h and score > 0.1:
            kps_raw[COCO_KEYPOINTS[i]] = {'x': float(kp[0]), 'y': float(kp[1])}
            confs_raw[COCO_KEYPOINTS[i]] = score
        else:
            kps_raw[COCO_KEYPOINTS[i]] = None
            confs_raw[COCO_KEYPOINTS[i]] = 0.0

    kps = dict(kps_raw)
    confs = dict(confs_raw)

    # 计算neck（肩膀中点）
    ls = kps.get('left_shoulder')
    rs = kps.get('right_shoulder')
    if ls and rs:
        kps['neck'] = {'x': (ls['x'] + rs['x']) / 2, 'y': (ls['y'] + rs['y']) / 2}
        confs['neck'] = (confs.get('left_shoulder', 0) + confs.get('right_shoulder', 0)) / 2

    # 视角估计
    view_angle = estimate_view_angle(kps, confs, w, h)

    # 身体轴估计
    body_axis = estimate_body_axis(kps, confs)

    # 六步法关键点修正
    kps = six_step_keypoint_correction(kps, confs, w, h)

    # PnP相机位姿估计
    camera_pose = estimate_camera_pose_pnp(kps, w, h, body_axis)
    if camera_pose.get('success') and camera_pose.get('yaw') is not None:
        va_deg = float(camera_pose['yaw'])
        print(f'[RTMPose] 使用PnP视角 {va_deg}° (estimate_view_angle返回 {view_angle.get("angle")}°)', file=sys.stderr)
    else:
        va_deg = view_angle.get('angle', 0)
        print(f'[RTMPose] PnP失败，使用estimate_view_angle视角 {va_deg}°', file=sys.stderr)

    # 关节角度计算（与DWPose完全相同的逻辑）
    joints = {}
    def pt(n):
        k = kps.get(n)
        return np.array([k['x'], k['y']]) if k else None

    joints['body'] = body_axis['body']
    joints['waist'] = body_axis['waist']
    joints['neck'] = {'x': 0., 'y': 0., 'z': 0.}
    joints['head'] = {'x': 0., 'y': 0., 'z': 0.}

    # 肩部和手臂
    for side in ['left', 'right']:
        s = pt(f'{side}_shoulder')
        e = pt(f'{side}_elbow')
        wr = pt(f'{side}_wrist')
        if s is not None and e is not None and wr is not None:
            sx_abs, sz = calc_joint_angles_3d(s, e, va_deg, 'shoulder', side)
            body_pitch = body_axis['body'].get('x', 0.)
            sx = sx_abs - body_pitch
            ua = e - s
            fa = wr - e
            ex_raw = angle_between(-ua, fa)
            ex = -abs(ex_raw)
            joints[f'{side}Shoulder'] = {'x': 0., 'y': 0., 'z': float(sz)}
            joints[f'{side}Arm'] = {'x': float(sx), 'y': 0., 'z': 0.}
            joints[f'{side}Forearm'] = {'x': float(ex), 'y': 0., 'z': 0.}
            joints[f'{side}Wrist'] = {'x': 0., 'y': 0., 'z': 0.}

    # 胯部和腿
    for side in ['left', 'right']:
        hp = pt(f'{side}_hip')
        k = pt(f'{side}_knee')
        a = pt(f'{side}_ankle')
        if hp is not None and k is not None and a is not None:
            lx_abs, lz = calc_joint_angles_3d(hp, k, va_deg, 'leg', side)
            waist_pitch = body_axis['waist'].get('x', 0.)
            lx = lx_abs - waist_pitch
            th = k - hp
            sh = a - k
            sx = angle_between(-th, sh)
            if sx < 0:
                sx = abs(sx)
            joints[f'{side}Leg'] = {'x': float(lx), 'y': 0., 'z': float(lz)}
            joints[f'{side}Shin'] = {'x': float(sx), 'y': 0., 'z': 0.}
            joints[f'{side}Ankle'] = {'x': 0., 'y': 0., 'z': 0.}

    dc = sum(1 for v in kps.values() if v is not None)

    # 归一化关键点坐标
    kp_norm = {}
    name_map = {
        'nose': 'head', 'neck': 'neck',
        'left_shoulder': 'leftShoulder', 'right_shoulder': 'rightShoulder',
        'left_elbow': 'leftArm', 'right_elbow': 'rightArm',
        'left_wrist': 'leftForearm', 'right_wrist': 'rightForearm',
        'left_hip': 'leftLeg', 'right_hip': 'rightLeg',
        'left_knee': 'leftShin', 'right_knee': 'rightShin',
        'left_ankle': 'leftAnkle', 'right_ankle': 'rightAnkle'
    }
    for coco_name, joint_name in name_map.items():
        k = kps.get(coco_name)
        if k:
            kp_norm[joint_name] = {'x': k['x'] / w, 'y': k['y'] / h}

    # body.z修正（用躯干向量）
    ls = kps.get('left_shoulder')
    rs = kps.get('right_shoulder')
    lh = kps.get('left_hip')
    rh = kps.get('right_hip')
    if ls and rs and lh and rh:
        sm_x = (float(ls['x']) + float(rs['x'])) / 2.0
        sm_y = (float(ls['y']) + float(rs['y'])) / 2.0
        hm_x = (float(lh['x']) + float(rh['x'])) / 2.0
        hm_y = (float(lh['y']) + float(rh['y'])) / 2.0
        torso_dx = sm_x - hm_x
        torso_dy = sm_y - hm_y
        corrected_bz = -math.atan2(torso_dx, -torso_dy)
        corrected_bz = max(-0.524, min(0.524, corrected_bz))
        body_axis['body']['z'] = float(corrected_bz)
        body_axis['waist']['z'] = float(corrected_bz * 0.5)
        joints['body']['z'] = float(corrected_bz)
        joints['waist']['z'] = float(corrected_bz * 0.5)

    # 置信度映射
    conf_map = {
        'nose': 'head', 'neck': 'neck',
        'left_shoulder': 'leftShoulder', 'right_shoulder': 'rightShoulder',
        'left_elbow': 'leftArm', 'right_elbow': 'rightArm',
        'left_wrist': 'leftForearm', 'right_wrist': 'rightForearm',
        'left_hip': 'leftLeg', 'right_hip': 'rightLeg',
        'left_knee': 'leftShin', 'right_knee': 'rightShin',
        'left_ankle': 'leftAnkle', 'right_ankle': 'rightAnkle'
    }
    confs_mapped = {}
    for coco_name, joint_name in conf_map.items():
        confs_mapped[joint_name] = confs.get(coco_name, 0.0)

    return {
        'success': dc >= 10,
        'keypoint_count': dc,
        'joints': joints,
        'view_angle': view_angle,
        'body_axis': body_axis,
        'keypoints_normalized': kp_norm,
        'keypoint_confidences': confs_mapped,
        'image_size': {'width': w, 'height': h},
        'camera_pose_pnp': camera_pose,
        'detector': 'rtmpose_humanart'
    }

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'error': '请提供图片路径'}))
        sys.exit(1)
    try:
        r = detect_pose(sys.argv[1])
        print(json.dumps(r, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({'error': str(e), 'success': False}, ensure_ascii=False))
        sys.exit(1)
