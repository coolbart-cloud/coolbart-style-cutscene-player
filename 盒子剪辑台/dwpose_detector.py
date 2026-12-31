"""
DWPose动漫图片关键点检测 + 关节角度 + 视角/身体轴非API识别
v3: 基于视角角度的3D向量分解，解决shoulder.z/leg.z混合x/z轴问题
"""
import sys, json, base64, io, math
import numpy as np
from PIL import Image

COCO_KEYPOINTS = ['nose','left_eye','right_eye','left_ear','right_ear',
    'left_shoulder','right_shoulder','left_elbow','right_elbow',
    'left_wrist','right_wrist','left_hip','right_hip',
    'left_knee','right_knee','left_ankle','right_ankle','neck']

def angle_between(v1, v2):
    return math.atan2(v1[0]*v2[1]-v1[1]*v2[0], np.dot(v1,v2))

def estimate_view_angle(kps, confs, img_w, img_h):
    nose=kps.get('nose'); le=kps.get('left_eye'); re=kps.get('right_eye')
    lear=kps.get('left_ear'); rear=kps.get('right_ear')
    r={'angle':0,'faceDirection':'front','confidence':0,'method':'none'}
    lv=lear is not None and confs.get('left_ear',0)>0.3
    rv=rear is not None and confs.get('right_ear',0)>0.3
    if lv and not rv:
        r['angle']=90; r['faceDirection']='left_profile'; r['confidence']=0.8; r['method']='ear_visibility'; return r
    if rv and not lv:
        r['angle']=270; r['faceDirection']='right_profile'; r['confidence']=0.8; r['method']='ear_visibility'; return r
    if le and re and nose:
        emx=(le['x']+re['x'])/2; ed=abs(le['x']-re['x']); no=nose['x']-emx
        nf=no/(ed+0.001)
        if abs(nf)<0.15 and lv and rv:
            r['angle']=0; r['faceDirection']='front'; r['confidence']=0.85; r['method']='eye_nose_symmetry'; return r
        if nf<-0.15:
            r['angle']=int(22.5+min(45,abs(nf)*60)); r['faceDirection']='left_34'; r['confidence']=0.7; r['method']='nose_offset'; return r
        if nf>0.15:
            r['angle']=int(360-(22.5+min(45,abs(nf)*60))); r['faceDirection']='right_34'; r['confidence']=0.7; r['method']='nose_offset'; return r
    ls=kps.get('left_shoulder'); rs=kps.get('right_shoulder')
    if ls and rs:
        sw=abs(ls['x']-rs['x'])
        if sw<img_w*0.08:
            if nose and nose['x']<(ls['x']+rs['x'])/2:
                r['angle']=90; r['faceDirection']='left_profile'
            else:
                r['angle']=270; r['faceDirection']='right_profile'
            r['confidence']=0.5; r['method']='shoulder_width'; return r
    return r

def estimate_body_axis(kps, confs):
    r={'body':{'x':0.,'y':0.,'z':0.},'waist':{'x':0.,'y':0.,'z':0.},'confidence':0,'method':'none'}
    ls=kps.get('left_shoulder'); rs=kps.get('right_shoulder')
    lh=kps.get('left_hip'); rh=kps.get('right_hip'); neck=kps.get('neck')
    sm=np.array([(ls['x']+rs['x'])/2,(ls['y']+rs['y'])/2]) if ls and rs else None
    hm=np.array([(lh['x']+rh['x'])/2,(lh['y']+rh['y'])/2]) if lh and rh else None
    if sm is not None and hm is not None:
        # 【修正】用身体中线角度（髋部中点→肩膀中点），而非肩膀连线角度
        # 身体中线向量 = 肩膀中点 - 髋部中点
        bodyVec = sm - hm
        # 相对于垂直向上(0,-1)的角度，正值=向右倾斜(图像x正方向)
        bz = math.atan2(bodyVec[0], -bodyVec[1])
        r['body']['z'] = float(bz)
        r['waist']['z'] = float(bz * 0.5)
    if neck and hm is not None:
        sp=np.array([neck['x']-hm[0],neck['y']-hm[1]]); v=np.array([0,-1])
        bx=max(-0.6,min(0.6,angle_between(v,sp))); r['body']['x']=float(bx); r['waist']['x']=float(bx*0.3)
    if ls and rs and lh and rh:
        sw=abs(rs['x']-ls['x']); hw=abs(rh['x']-lh['x']); wr=sw/(hw+0.001)
        if wr<0.8:
            nose=kps.get('nose')
            if nose and sm is not None:
                r['body']['y']=0.3 if nose['x']<sm[0] else -0.3
    cp=[]
    if ls and rs: cp.append(min(confs.get('left_shoulder',0),confs.get('right_shoulder',0)))
    if lh and rh: cp.append(min(confs.get('left_hip',0),confs.get('right_hip',0)))
    if neck: cp.append(confs.get('neck',0))
    if cp: r['confidence']=float(sum(cp)/len(cp)); r['method']='shoulder_hip_spine'
    # 【坐标系统一】x/z轴取负，转为3D坐标系（x负值=后仰，z负值=向右倾斜，与前端applyPose一致）
    r['body']['x'] = -r['body']['x']
    r['waist']['x'] = -r['waist']['x']
    r['body']['z'] = -r['body']['z']
    r['waist']['z'] = -r['waist']['z']
    return r


def estimate_camera_pose_pnp(kps, img_w, img_h, body_axis=None):
    """【PnP标准算法】用身体关键点(肩膀/髋部/脖子/鼻子)的2D-3D对应求解相机位姿(yaw+pitch)
    参考: OpenCV solvePnP + Head Pose Estimation标准流程
    只用身体轴相关关键点，不用四肢(四肢动作变化大会干扰视角估计)
    """
    try:
        import cv2
    except ImportError:
        return {'success': False, 'reason': 'cv2 not available'}

    # 标准3D身体关节坐标（v4 口径，s=VOXEL_SIZE=0.3，身体轴旋转为0, 人物面向+z）
    # DWPose 的 left/right 是人物自己的左右（COCO 人体语义），不是观察者视角。
    # 标准右手系下人物面向 +Z，其 left 落在 +X。第 12 轮 L1 翻正后此处随之改号；
    # 原来写 -x 是因为旧骨架的 left 落在 -X，与真值源 js/skeleton-manifest.js 相反。
    # 坐标派生自 v4 js/characters.js 骨架层级（group 原点=脚底；偏移单位 s，再乘 s=0.3）：
    #   waist=2.9s；肩 +1.85s、颈 +2.1s、头 +0.3s；髋 -0.3s；肩宽 1.05s、髋宽 0.35s；
    #   鼻子头局部 y=0.1s、前向 z=0.7s。
    #   shoulderX=±0.315, hipX=±0.105；shoulderY=1.425, hipY=0.78, neckY=1.50,
    #   headY=1.59, noseY=1.62, noseZ=0.21。
    # 3D身体关节坐标（v4，身体轴旋转为0, 人物面向+z, y向上）
    # 注意: OpenCV相机坐标系y向下, 但PnP求解的旋转矩阵会自动处理这个差异
    # 关键是yaw/pitch提取时要正确处理符号
    body_3d = {
        'left_shoulder':  ( 0.315, 1.425, 0.0),
        'right_shoulder': (-0.315, 1.425, 0.0),
        'left_hip':       ( 0.105, 0.78,  0.0),
        'right_hip':      (-0.105, 0.78,  0.0),
        'neck':            (0.0,    1.50,  0.0),
        'nose':            (0.0,    1.62,  0.21),  # 鼻子在头部前方(+z)
    }

    object_points = []
    image_points = []
    used_names = []
    for name, obj_pt in body_3d.items():
        k = kps.get(name)
        if k and k.get('x') is not None and k.get('y') is not None:
            object_points.append(obj_pt)
            image_points.append((float(k['x']), float(k['y'])))
            used_names.append(name)

    if len(object_points) < 4:
        return {'success': False, 'reason': '不足4个身体关键点(实际%d)' % len(object_points)}

    object_points = np.array(object_points, dtype=np.float32)
    image_points = np.array(image_points, dtype=np.float32)

    # 相机内参(假设焦距=图像宽度, 主点=图像中心, 无畸变)
    focal = float(img_w)
    camera_matrix = np.array([
        [focal, 0, img_w/2.0],
        [0, focal, img_h/2.0],
        [0, 0, 1]
    ], dtype=np.float32)
    dist_coeffs = np.zeros((4, 1), dtype=np.float32)

    # PnP求解(迭代法最稳定)
    success, rvec, tvec = cv2.solvePnP(
        object_points, image_points, camera_matrix, dist_coeffs,
        flags=cv2.SOLVEPNP_ITERATIVE
    )
    if not success:
        return {'success': False, 'reason': 'solvePnP failed'}

    # 旋转向量→旋转矩阵
    rmat, _ = cv2.Rodrigues(rvec)

    # PnP返回的是"物体在相机坐标系中的旋转"
    # 我们需要的是"相机在物体坐标系中的旋转" = rmat的转置
    cam_rmat = rmat.T

    # 【用相机前方向手动计算yaw和pitch】(RQDecomp3x3分解不可靠)
    # cam_rmat是相机在物体坐标系中的旋转矩阵, 将相机坐标→物体坐标
    # 相机的前方向(在物体坐标系中) = cam_rmat * (0,0,1) = cam_rmat的第三列
    forward_x = float(cam_rmat[0, 2])
    forward_y = float(cam_rmat[1, 2])
    forward_z = float(cam_rmat[2, 2])

    # yaw: 相机位置方向 = -前方向(相机看向的反方向就是相机所在位置)
    # 验证: 相机在正前方(+z), 前方向=(0,0,-1), 位置方向=(0,0,1), yaw=atan2(0,1)=0° ✓
    #       相机在左侧(-x), 前方向=(1,0,0), 位置方向=(-1,0,0), yaw=atan2(-1,0)=270° ✓
    yaw_rad = math.atan2(-forward_x, -forward_z)
    yaw_deg = math.degrees(yaw_rad) % 360

    # pitch: 3D模型y向上, OpenCV y向下, PnP旋转矩阵包含y轴翻转
    # 导致前方向y符号已自动翻转, 所以直接用forward_y即可(不取反)
    # 验证: 前方向y=0.303 → pitch=+17.7°仰视 ✓
    horiz = math.sqrt(forward_x**2 + forward_z**2)
    pitch_rad = math.atan2(forward_y, horiz)
    pitch_deg = math.degrees(pitch_rad)

    # roll: 相机绕视线轴的倾斜(用肩膀连线的2D角度估计，比PnP矩阵分解更可靠)
    # 肩膀连线在2D图像中的角度 = 相机roll的负值
    ls_2d = kps.get('left_shoulder')
    rs_2d = kps.get('right_shoulder')
    if ls_2d and rs_2d:
        shoulder_dx = float(rs_2d['x']) - float(ls_2d['x'])
        shoulder_dy = float(rs_2d['y']) - float(ls_2d['y'])
        # 肩膀连线角度(图像y向下，所以取负)
        shoulder_angle_rad = math.atan2(-shoulder_dy, shoulder_dx)
        roll_deg = math.degrees(shoulder_angle_rad)
    else:
        roll_deg = 0.0

    return {
        'success': True,
        'yaw': round(yaw_deg, 1),
        'pitch': round(pitch_deg, 1),
        'roll': round(roll_deg, 1),
        'forward': [round(forward_x,3), round(forward_y,3), round(forward_z,3)],
        'method': 'pnp_body_keypoints',
        'keypoint_count': len(object_points),
        'used_keypoints': used_names,
        'tvec': [round(float(tvec[0][0]),3), round(float(tvec[1][0]),3), round(float(tvec[2][0]),3)]
    }


def decompose_2d_to_3d(vec_2d, view_angle_deg):
    """
    将2D画面向量分解为3D空间分量（基于视角角度）
    视角定义: 0°=正面, 90°=左侧面(脸朝左), 270°=右侧面(脸朝右)
    画面x向右为正, 画面y向下为正
    3D: x=前后(正=后), y=上下(正=上), z=左右(正=右)
    """
    theta = math.radians(view_angle_deg)
    # 画面水平方向分解: cos(theta)->z轴(左右), sin(theta)->x轴(前后)
    x_3d = vec_2d[0] * math.sin(theta)  # 前后分量
    z_3d = vec_2d[0] * math.cos(theta)  # 左右分量
    y_3d = -vec_2d[1]  # 画面y向下为正，3D中向上为正，取反
    return np.array([x_3d, y_3d, z_3d])

def calc_joint_angles_3d(proximal, distal, view_angle_deg, joint_type='shoulder', side='right'):
    """
    【绝对角度体系 v2】计算肢体与地面垂直方向的绝对夹角
    核心原则：
    - x轴(pitch): 直接从2D画面读取与垂直方向的夹角，不做视角修正/预设
      身体主轴已通过相机旋转对齐，在此对齐视角下2D角度即身体局部坐标系角度
      符号：远端高于近端=前屈(正)，远端低于近端=后伸(负)
    - z轴(abduction): 水平分量的左右部分，基于视角分解（保留原有方法）
    - side: 'left'或'right'，左侧肢体的z轴取反
    """
    limb_2d = distal - proximal
    theta = math.radians(view_angle_deg)
    vertical = abs(limb_2d[1]) + 0.001

    if joint_type == 'shoulder':
        # 【手臂视角分解法 v3】将2D肢体向量分解为3D前后/上下分量，准确判断前后方向
        # 解决原方法基于"远端高低"判断前后，对水平前伸/弯曲手臂判断错误的问题
        # decompose_2d_to_3d定义: x_3d=前后(正=后), y_3d=上下(正=上), z_3d=左右(正=右)
        # 【符号修正】原公式x_3d=vec_2d[0]*sin(theta)符号错误，几何验证画面左侧=角色前方
        # 修正为x_3d=-vec_2d[0]*sin(theta)
        x_3d = -limb_2d[0] * math.sin(theta)  # 前后分量（正=后，负=前）
        y_3d = -limb_2d[1]  # 上下分量（正=上，图像y向下所以取反）
        # pitch：在前后-上下平面内与垂直方向的夹角大小
        pitch_denom = abs(y_3d) + 0.001
        angle_mag = math.atan2(abs(x_3d), pitch_denom)
        # 符号：向前(x_3d<0)=前屈(正)，向后(x_3d>0)=后伸(负)
        angle_x = angle_mag if x_3d < 0 else -angle_mag
    else:
        # 【腿部】保持原方法：基于远端高低 + 3/4侧面视角修正
        # 腿部动作幅度大，远端高低能较好反映前后方向
        angle_mag = math.atan2(abs(limb_2d[0]), vertical)
        # 【腿部视角修正】3/4侧面视角下前后方向被2D投影压缩，用1/sin(视角)修正
        angle_to_front = min(view_angle_deg % 180, 180 - view_angle_deg % 180)
        sin_factor = math.sin(math.radians(angle_to_front))
        correction = 1.0 / (sin_factor + 0.05)
        angle_mag = min(angle_mag * correction, math.pi)
        angle_x = angle_mag if limb_2d[1] < 0 else -angle_mag
    # z轴：外展（视角分解）
    horizontal_z = limb_2d[0] * math.cos(theta)
    angle_z = math.atan2(horizontal_z, vertical)
    if side == 'left':
        angle_z = -angle_z
    return angle_x, angle_z

def six_step_keypoint_correction(kps, confs, w, h):
    """
    【六步法关键点修正】按身体→头部→左腿→右腿→左臂→右臂顺序识别
    基于方向一致性和长度比例修正部位混淆
    """
    import sys
    def log(msg): sys.stderr.write(msg + '\n')
    
    corrected = dict(kps)
    
    def dist(a, b):
        if not a or not b: return 0
        return math.sqrt((a['x']-b['x'])**2 + (a['y']-b['y'])**2)
    
    def avg(a, b):
        if not a: return b
        if not b: return a
        return {'x': (a['x']+b['x'])/2, 'y': (a['y']+b['y'])/2}
    
    def angle_between(v1, v2):
        """计算两个向量的夹角（度）"""
        dot = v1[0]*v2[0] + v1[1]*v2[1]
        det = v1[0]*v2[1] - v1[1]*v2[0]
        return math.degrees(math.atan2(det, dot))
    
    # ===== 第一步：身体（躯干）=====
    ls = kps.get('left_shoulder'); rs = kps.get('right_shoulder')
    lh = kps.get('left_hip'); rh = kps.get('right_hip')
    shoulder_mid = avg(ls, rs)
    hip_mid = avg(lh, rh)
    
    if not shoulder_mid or not hip_mid:
        log('[六步法] 躯干关键点缺失，无法修正')
        return corrected
    
    torso_len = dist(shoulder_mid, hip_mid)
    if torso_len < 10:
        log('[六步法] 躯干长度异常短，无法修正')
        return corrected
    
    log(f'[六步法] 第一步：躯干确定，长度={torso_len:.1f}px')
    
    # 【第13轮：删除「左右交换检测」】
    # 原代码：if ls and rs: if ls['x'] > rs['x']: 交换全部 8 对左右关键点。
    # 它的依据是「左肩应该在画面左」——这是**观察者视角**假设。
    # 但 COCO 关键点的 left 是人物自己的左：人物面向相机时，人物左肩正落在画面右侧，
    # 该条件恰好触发 ⇒ 正面人物被翻转、背面人物不被翻转。触发与否还取决于是否缺肩。
    #
    # 实测（07-探针/2026-11-09-手性回归/p-i6-e2e.py，构造「左臂水平外展」关键点）：
    #   正面 + 交换  ⇒ leftArm.x=-0.089  rightArm.x=+1.571  左臂被当成右臂
    #   正面 − 交换  ⇒ leftArm.x=-1.571  rightArm.x=+0.089  正确
    #   背面 ± 交换  ⇒ 两种都是 leftArm.x=-1.571（背面从不触发交换）
    #
    # 下游 pose-mapper 的 applyLimbStage2 消费 keypoints_normalized 且不做朝向补偿，
    # 它期望 COCO 语义。所以这段交换是净损失，删除后正反两面同时正确。
    
    # ===== 第二步：头部 =====
    neck = kps.get('neck')
    nose = kps.get('nose')
    expected_head_y = shoulder_mid['y'] - torso_len * 0.4
    expected_head_x = shoulder_mid['x']
    
    if nose:
        if nose['y'] > shoulder_mid['y'] or abs(nose['y'] - shoulder_mid['y']) > torso_len * 1.0:
            log(f'[六步法] 第二步：头部位置异常，修正')
            corrected['nose'] = {'x': expected_head_x, 'y': expected_head_y}
    else:
        corrected['nose'] = {'x': expected_head_x, 'y': expected_head_y}
    
    # ===== 第三、四步：左右腿 — 基于方向一致性和长度比例 =====
    expected_upper_leg = torso_len * 0.7  # 大腿约为躯干的0.7倍
    expected_lower_leg = torso_len * 0.7  # 小腿约为躯干的0.7倍
    
    for side in ['left', 'right']:
        hip = kps.get(f'{side}_hip')
        knee = kps.get(f'{side}_knee')
        ankle = kps.get(f'{side}_ankle')
        
        if not hip:
            hip = lh if side == 'left' else rh
            corrected[f'{side}_hip'] = hip
        
        if not knee or not ankle:
            continue
        
        # 检查大腿长度
        thigh_len = dist(hip, knee)
        if thigh_len < expected_upper_leg * 0.3 or thigh_len > expected_upper_leg * 2.5:
            log(f'[六步法] 第三步：{side}大腿长度异常({thigh_len:.1f}px，期望~{expected_upper_leg:.1f}px)')
            # 不直接修正位置，因为踢腿动作可能方向不同
            # 但标记为可疑
        
        # 检查小腿长度
        shin_len = dist(knee, ankle)
        if shin_len < expected_lower_leg * 0.2:
            log(f'[六步法] 第四步：{side}小腿过短({shin_len:.1f}px)，疑似踝部错误')
            # 基于大腿方向延伸估算踝部位置
            thigh_dir = (knee['x'] - hip['x'], knee['y'] - hip['y'])
            thigh_dir_len = math.sqrt(thigh_dir[0]**2 + thigh_dir[1]**2)
            if thigh_dir_len > 0:
                thigh_dir = (thigh_dir[0]/thigh_dir_len, thigh_dir[1]/thigh_dir_len)
                # 小腿方向与大腿成一定夹角（膝关节弯曲）
                # 简化：沿大腿方向延伸
                new_ankle = {
                    'x': knee['x'] + thigh_dir[0] * expected_lower_leg,
                    'y': knee['y'] + thigh_dir[1] * expected_lower_leg
                }
                # 限制在图像范围内
                new_ankle['x'] = max(0, min(w, new_ankle['x']))
                new_ankle['y'] = max(0, min(h, new_ankle['y']))
                corrected[f'{side}_ankle'] = new_ankle
                log(f'  修正踝部为({new_ankle["x"]:.0f},{new_ankle["y"]:.0f})')
        
        # 检查膝关节夹角是否合理（0-150度）
        if hip and knee and ankle:
            v1 = (hip['x']-knee['x'], hip['y']-knee['y'])
            v2 = (ankle['x']-knee['x'], ankle['y']-knee['y'])
            knee_angle = abs(angle_between(v1, v2))
            if knee_angle > 160:
                log(f'[六步法] {side}膝关节过直({knee_angle:.1f}°)，可能识别错误')
    
    # ===== 第五、六步：左右臂 — 基于方向一致性和长度比例 =====
    expected_upper_arm = torso_len * 0.5  # 上臂约为躯干的0.5倍
    expected_forearm = torso_len * 0.5     # 前臂约为躯干的0.5倍
    
    for side in ['left', 'right']:
        shoulder = kps.get(f'{side}_shoulder')
        elbow = kps.get(f'{side}_elbow')
        wrist = kps.get(f'{side}_wrist')
        
        if not shoulder:
            shoulder = ls if side == 'left' else rs
            corrected[f'{side}_shoulder'] = shoulder
        
        if not elbow or not wrist:
            continue
        
        # 检查上臂长度
        upper_len = dist(shoulder, elbow)
        if upper_len < expected_upper_arm * 0.2:
            log(f'[六步法] 第五步：{side}上臂过短({upper_len:.1f}px)，疑似肘部错误')
            # 基于躯干方向估算肘部位置（手臂自然下垂）
            corrected[f'{side}_elbow'] = {
                'x': shoulder['x'],
                'y': shoulder['y'] + expected_upper_arm
            }
            log(f'  修正肘部为({corrected[f"{side}_elbow"]["x"]:.0f},{corrected[f"{side}_elbow"]["y"]:.0f})')
            elbow = corrected[f'{side}_elbow']
        
        # 检查前臂长度
        forearm_len = dist(elbow, wrist)
        if forearm_len < expected_forearm * 0.2 or forearm_len > expected_forearm * 3.0:
            log(f'[六步法] 第六步：{side}前臂长度异常({forearm_len:.1f}px)，疑似腕部错误')
            # 基于上臂方向延伸估算腕部位置
            upper_dir = (elbow['x'] - shoulder['x'], elbow['y'] - shoulder['y'])
            upper_dir_len = math.sqrt(upper_dir[0]**2 + upper_dir[1]**2)
            if upper_dir_len > 0:
                upper_dir = (upper_dir[0]/upper_dir_len, upper_dir[1]/upper_dir_len)
                new_wrist = {
                    'x': elbow['x'] + upper_dir[0] * expected_forearm,
                    'y': elbow['y'] + upper_dir[1] * expected_forearm
                }
                new_wrist['x'] = max(0, min(w, new_wrist['x']))
                new_wrist['y'] = max(0, min(h, new_wrist['y']))
                corrected[f'{side}_wrist'] = new_wrist
                log(f'  修正腕部为({new_wrist["x"]:.0f},{new_wrist["y"]:.0f})')
        
        # 检查肘关节夹角
        if shoulder and elbow and wrist:
            v1 = (shoulder['x']-elbow['x'], shoulder['y']-elbow['y'])
            v2 = (wrist['x']-elbow['x'], wrist['y']-elbow['y'])
            elbow_angle = abs(angle_between(v1, v2))
            if elbow_angle > 170:
                log(f'[六步法] {side}肘关节过直({elbow_angle:.1f}°)')
    
    log('[六步法] 关键点修正完成')
    return corrected

def inference_pose(session, bboxes, image):
    """
    DWPose SimCC 关键点推理（自包含实现）

    模型规格（dw-ll_ucoco_384.onnx）：
      - 输入 input: [batch, 3, 384, 288]（H=384, W=288）
      - 输出 simcc_x: [batch, 133, 576]（x 轴 SimCC 分类，576=288*2）
      - 输出 simcc_y: [batch, 133, 768]（y 轴 SimCC 分类，768=384*2）

    对整图直接推理，针对该模型的 SimCC 输出（非 heatmap）用 argmax 解码前 18 个 COCO 关键点。
    """
    H_IN, W_IN = 384, 288
    img_h, img_w = image.shape[:2]

    # 预处理：整图 resize 到模型输入尺寸，RGB→BGR→/255→NCHW
    # 注意：ControlNet DWPose onnxpose.py 标准预处理只做 /255，不做 ImageNet mean/std 归一化
    from PIL import Image as _PILImage
    pil = _PILImage.fromarray(image.astype('uint8'))
    pil = pil.resize((W_IN, H_IN), _PILImage.BILINEAR)
    arr = np.asarray(pil, dtype=np.float32) / 255.0
    arr = arr[:, :, ::-1]  # RGB -> BGR
    arr = arr.transpose(2, 0, 1)[None, ...].astype(np.float32)

    out = session.run(None, {'input': arr})
    simcc_x = out[0]  # [1, 133, 576]
    simcc_y = out[1]  # [1, 133, 768]

    # SimCC 解码：argmax 得到分类索引，除以 2 得到原图尺寸坐标，再映射回原图
    simcc_x = simcc_x[0]  # [133, 576]
    simcc_y = simcc_y[0]  # [133, 768]
    n_kpts = 18  # 只用前 18 个 COCO 关键点
    keypoints = np.zeros((1, n_kpts, 2), dtype=np.float32)
    scores = np.zeros((1, n_kpts), dtype=np.float32)

    x_scale = W_IN / float(simcc_x.shape[1])  # 576 分类 → 288 像素
    y_scale = H_IN / float(simcc_y.shape[1])  # 768 分类 → 384 像素

    for i in range(n_kpts):
        sx = simcc_x[i]
        sy = simcc_y[i]
        cx = int(np.argmax(sx))
        cy = int(np.argmax(sy))
        # 置信度用 sigmoid(raw)（heatmap 模型语义，raw∈[-∞,∞]→[0,1]），
        # 而非 softmax 概率（SimCC 576/768 类上 softmax max≈0.003，会被 0.1 阈值误杀）
        def _sigmoid(v): return 1.0 / (1.0 + np.exp(-v))
        score = float(_sigmoid(sx[cx]) * _sigmoid(sy[cy]))
        # 分类索引 → 模型坐标 → 原图坐标
        x_model = cx * (W_IN / simcc_x.shape[1])
        y_model = cy * (H_IN / simcc_y.shape[1])
        keypoints[0, i, 0] = x_model * (img_w / W_IN)
        keypoints[0, i, 1] = y_model * (img_h / H_IN)
        scores[0, i] = score

    return keypoints, scores

def detect_pose(image_input):
    import onnxruntime as ort
    # 【迁移修正】模型目录从 projects 硬编码改为脚本同级的 dwpose_models（同端口搬迁后自包含）
    import os
    MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dwpose_models')
    if isinstance(image_input,str) and image_input.startswith('data:'):
        img=Image.open(io.BytesIO(base64.b64decode(image_input.split(',',1)[1]))).convert('RGB')
    elif isinstance(image_input,str): img=Image.open(image_input).convert('RGB')
    elif isinstance(image_input,bytes): img=Image.open(io.BytesIO(image_input)).convert('RGB')
    else: raise ValueError(f'不支持的输入类型: {type(image_input)}')
    ia=np.array(img); h,w=ia.shape[:2]
    # 直接对整张图片进行姿态估计
    session_pose = ort.InferenceSession(os.path.join(MODEL_DIR, 'dw-ll_ucoco_384.onnx'), providers=['CPUExecutionProvider'])
    keypoints, scores = inference_pose(session_pose, np.array([]), ia)
    if len(keypoints) == 0:
        return {'success':False,'error':'姿态估计失败','keypoint_count':0}
    kps={}; confs={}
    for i in range(18):
        kp = keypoints[0, i]
        score = float(scores[0, i])
        # 过滤超出图像范围的关键点
        if 0 <= kp[0] <= w and 0 <= kp[1] <= h and score > 0.1:
            kps[COCO_KEYPOINTS[i]]={'x':float(kp[0]),'y':float(kp[1])}
            confs[COCO_KEYPOINTS[i]]=score
        else:
            kps[COCO_KEYPOINTS[i]]=None
            confs[COCO_KEYPOINTS[i]]=0.0
    # 【修复neck】inference_pose返回的索引17不是neck，需要自己计算
    ls = kps.get('left_shoulder'); rs = kps.get('right_shoulder')
    if ls and rs:
        kps['neck'] = {'x': (ls['x']+rs['x'])/2, 'y': (ls['y']+rs['y'])/2}
        confs['neck'] = (confs.get('left_shoulder',0) + confs.get('right_shoulder',0)) / 2
    view_angle=estimate_view_angle(kps,confs,w,h)
    body_axis=estimate_body_axis(kps,confs)
    # 【六步法关键点修正】按身体→头部→左腿→右腿→左臂→右臂顺序识别
    # 必须在PnP之前执行，因为六步法会修正部位混淆与关节过直，影响PnP视角估计
    kps = six_step_keypoint_correction(kps, confs, w, h)
    # 【PnP相机位姿估计】用修正后的关键点求解准确的yaw+pitch
    # 原因：estimate_view_angle对动漫人物常返回错误视角(如34°而非331.7°)
    # 导致calc_joint_angles_3d基于错误视角计算所有关节角度
    camera_pose = estimate_camera_pose_pnp(kps, w, h, body_axis)
    if camera_pose.get('success') and camera_pose.get('yaw') is not None:
        va_deg = float(camera_pose['yaw'])
        print(f'[DWPose] 使用PnP视角 {va_deg}° (estimate_view_angle返回 {view_angle.get("angle")}°)', file=sys.stderr)
    else:
        va_deg = view_angle.get('angle', 0)
        print(f'[DWPose] PnP失败，使用estimate_view_angle视角 {va_deg}°', file=sys.stderr)

    joints={}
    def pt(n):
        k=kps.get(n); return np.array([k['x'],k['y']]) if k else None
    joints['body']=body_axis['body']; joints['waist']=body_axis['waist']
    joints['neck']={'x':0.,'y':0.,'z':0.}; joints['head']={'x':0.,'y':0.,'z':0.}
    # 肩部和手臂：【绝对角度体系】大臂和小臂都计算绝对pitch，肘部弯曲=父子之差
    for side in ['left','right']:
        s=pt(f'{side}_shoulder'); e=pt(f'{side}_elbow'); wr=pt(f'{side}_wrist')
        if s is not None and e is not None and wr is not None:
            # 大臂绝对pitch和外展（相对于地面）
            sx_abs, sz = calc_joint_angles_3d(s, e, va_deg, 'shoulder', side)
            # 【参考系转换】大臂pitch从绝对(相对于地面)转为相对(相对于body)
            # 坐标系统一后body.x直接是3D坐标系（负值=后仰）
            # arm相对于地面 = arm.x_relative + body.x，所以 arm.x_relative = arm.x_absolute - body.x
            body_pitch = body_axis['body'].get('x', 0.)
            sx = sx_abs - body_pitch
            # 肘部弯曲：上臂和前臂的夹角（angle_between，天然是相对角度）
            ua=e-s; fa=wr-e
            ex_raw = angle_between(-ua, fa)
            # 人体结构约束：肘部只能向后弯(负值)，取绝对值后取负确保符号一致
            ex = -abs(ex_raw)
            joints[f'{side}Shoulder']={'x':0.,'y':0.,'z':float(sz)}
            joints[f'{side}Arm']={'x':float(sx),'y':0.,'z':0.}
            joints[f'{side}Forearm']={'x':float(ex),'y':0.,'z':0.}; joints[f'{side}Wrist']={'x':0.,'y':0.,'z':0.}
    # 胯部和腿：【绝对角度体系】大腿和小腿都计算绝对pitch，膝盖弯曲=父子之差
    for side in ['left','right']:
        hp=pt(f'{side}_hip'); k=pt(f'{side}_knee'); a=pt(f'{side}_ankle')
        if hp is not None and k is not None and a is not None:
            # 大腿绝对pitch和外展（相对于地面）
            lx_abs, lz = calc_joint_angles_3d(hp, k, va_deg, 'leg', side)
            # 【参考系转换】大腿pitch从绝对(相对于地面)转为相对(相对于waist)
            # 坐标系统一后waist.x直接是3D坐标系（负值=后仰）
            # leg.x_relative = leg.x_absolute - waist.x
            waist_pitch = body_axis['waist'].get('x', 0.)
            lx = lx_abs - waist_pitch
            # 膝关节弯曲：angle_between（天然是相对角度）
            th=k-hp; sh=a-k
            sx = angle_between(-th, sh)
            # 人体结构约束：膝盖只能向后弯(正值)
            if sx < 0:
                sx = abs(sx)
            joints[f'{side}Leg']={'x':float(lx),'y':0.,'z':float(lz)}
            joints[f'{side}Shin']={'x':float(sx),'y':0.,'z':0.}; joints[f'{side}Ankle']={'x':0.,'y':0.,'z':0.}
    dc=sum(1 for v in kps.values() if v is not None)
    # 归一化关键点坐标[0,1]，用于视角精调的重投影误差
    kp_norm = {}
    name_map = {'nose':'head','neck':'neck','left_shoulder':'leftShoulder','right_shoulder':'rightShoulder',
                'left_elbow':'leftArm','right_elbow':'rightArm','left_wrist':'leftForearm','right_wrist':'rightForearm',
                'left_hip':'leftLeg','right_hip':'rightLeg','left_knee':'leftShin','right_knee':'rightShin',
                'left_ankle':'leftAnkle','right_ankle':'rightAnkle'}
    for coco_name, joint_name in name_map.items():
        k = kps.get(coco_name)
        if k:
            kp_norm[joint_name] = {'x': k['x']/w, 'y': k['y']/h}
    # 【修正body.z】用躯干向量(髋部中点→肩膀中点)计算，而非肩膀连线
    # 原理：躯干在标准姿态下是垂直的(x=z=0)，不会因视角产生投影倾斜
    # 所以躯干的2D倾斜直接反映身体左右歪(body.z)，不需要视角修正
    # 肩膀连线则不同，它会因视角产生投影倾斜，所以之前用肩膀连线算body.z是错的
    ls = kps.get('left_shoulder'); rs = kps.get('right_shoulder')
    lh = kps.get('left_hip'); rh = kps.get('right_hip')
    if ls and rs and lh and rh:
        sm_x = (float(ls['x']) + float(rs['x'])) / 2.0
        sm_y = (float(ls['y']) + float(rs['y'])) / 2.0
        hm_x = (float(lh['x']) + float(rh['x'])) / 2.0
        hm_y = (float(lh['y']) + float(rh['y'])) / 2.0
        # 躯干向量 = 肩膀中点 - 髋部中点(图像y向下)
        torso_dx = sm_x - hm_x
        torso_dy = sm_y - hm_y  # 负值表示肩膀在髋部上方
        # 躯干相对于垂直线(向上方向(0,-1))的倾斜角度
        # 【关键修正】Three.js中正rotation.z=左肩向上右肩向下(身体向右歪)，从右前侧相机看躯干从右下到左上
        # 图像中躯干从左下到右上表示身体向左歪，需取反。通过躯干叠加层对比验证。
        corrected_bz = -math.atan2(torso_dx, -torso_dy)
        # 限制在合理范围(±30°)
        corrected_bz = max(-0.524, min(0.524, corrected_bz))
        body_axis['body']['z'] = float(corrected_bz)
        body_axis['waist']['z'] = float(corrected_bz * 0.5)
        # 更新joints中的body.z
        joints['body']['z'] = float(corrected_bz)
        joints['waist']['z'] = float(corrected_bz * 0.5)
    # 置信度键名映射：COCO名称 → 关节名称
    conf_map = {'nose':'head','neck':'neck','left_shoulder':'leftShoulder','right_shoulder':'rightShoulder',
                'left_elbow':'leftArm','right_elbow':'rightArm','left_wrist':'leftForearm','right_wrist':'rightForearm',
                'left_hip':'leftLeg','right_hip':'rightLeg','left_knee':'leftShin','right_knee':'rightShin',
                'left_ankle':'leftAnkle','right_ankle':'rightAnkle'}
    confs_mapped = {}
    for coco_name, joint_name in conf_map.items():
        confs_mapped[joint_name] = confs.get(coco_name, 0.0)
    
    return {'success':dc>=10,'keypoint_count':dc,'joints':joints,'view_angle':view_angle,'body_axis':body_axis,'keypoints_normalized':kp_norm,'keypoint_confidences':confs_mapped,'image_size':{'width':w,'height':h},'camera_pose_pnp':camera_pose}

if __name__=='__main__':
    if len(sys.argv)<2: print(json.dumps({'error':'请提供图片路径'})); sys.exit(1)
    try:
        r=detect_pose(sys.argv[1]); print(json.dumps(r,ensure_ascii=False))
    except Exception as e: print(json.dumps({'error':str(e),'success':False},ensure_ascii=False)); sys.exit(1)
