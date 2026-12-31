// ============================================================
// quad-tree.js — 纯 2D 矩形四叉树（空间分区）
// 用于套装放置后，在最大空节点中填充装饰件。
// 纯 ESM 模块，零依赖。
//
// 坐标约定：rect = { x, z, w, d }，x/z 为最小角，w/d 为宽深。
// 仅在水平面 (x,z) 分区，y 不参与。
// ============================================================

/**
 * 矩形四叉树节点。
 */
export class QuadTreeNode {
  /**
   * @param {object} rect {x,z,w,d} 本节点覆盖的矩形
   * @param {number} [maxDepth=6] 最大递归深度
   * @param {number} [depth=0] 当前深度（内部使用）
   */
  constructor(rect, maxDepth = 6, depth = 0) {
    this.x = rect.x;
    this.z = rect.z;
    this.w = rect.w;
    this.d = rect.d;
    this.maxDepth = maxDepth;
    this.depth = depth;
    this.children = null; // 4 个象限，懒初始化
    this.occupied = false; // 本节点是否被一个完整矩形占满
  }

  /** 将当前节点四分为 4 个子象限 */
  _subdivide() {
    if (this.children) return;
    const hw = Math.floor(this.w / 2);
    const hd = Math.floor(this.d / 2);
    const w1 = hw;
    const w2 = this.w - hw;
    const d1 = hd;
    const d2 = this.d - hd;
    this.children = [
      new QuadTreeNode({ x: this.x, z: this.z, w: w1, d: d1 }, this.maxDepth, this.depth + 1),
      new QuadTreeNode({ x: this.x + w1, z: this.z, w: w2, d: d1 }, this.maxDepth, this.depth + 1),
      new QuadTreeNode({ x: this.x, z: this.z + d1, w: w1, d: d2 }, this.maxDepth, this.depth + 1),
      new QuadTreeNode({ x: this.x + w1, z: this.z + d1, w: w2, d: d2 }, this.maxDepth, this.depth + 1),
    ];
  }

  /**
   * 插入一个占用矩形。
   * @param {object} rect {x,z,w,d}
   * @returns {boolean} 是否成功（矩形与本节点相交才插入）
   */
  insert(rect) {
    if (!this._intersects(rect)) return false;
    // 到达最大深度或本节点已占满：直接标记
    if (this.depth >= this.maxDepth || this.occupied) {
      this.occupied = true;
      return true;
    }
    // 矩形完全覆盖本节点：标记整节点占用
    if (this._covers(rect)) {
      this.occupied = true;
      return true;
    }
    this._subdivide();
    let any = false;
    for (const c of this.children) {
      if (c.insert(rect)) any = true;
    }
    return any;
  }

  /**
   * 判断一个矩形是否与已占用区域相交。
   * @param {object} rect {x,z,w,d}
   * @returns {boolean} true=被占用（碰撞）
   */
  isOccupied(rect) {
    if (!this._intersects(rect)) return false;
    if (this.occupied) return true;
    if (!this.children) return false;
    for (const c of this.children) {
      if (c.isOccupied(rect)) return true;
    }
    return false;
  }

  /**
   * 收集所有「空闲叶子节点」（未被占用、无子节点），按面积降序返回。
   * @returns {Array<object>} rect 数组
   */
  getLargestEmptyNodes() {
    const out = [];
    this._collectEmpty(out);
    out.sort((a, b) => b.w * b.d - a.w * a.d);
    return out;
  }

  _collectEmpty(out) {
    if (this.occupied) return;
    if (!this.children) {
      out.push({ x: this.x, z: this.z, w: this.w, d: this.d });
      return;
    }
    for (const c of this.children) c._collectEmpty(out);
  }

  _intersects(r) {
    return (
      r.x < this.x + this.w &&
      r.x + r.w > this.x &&
      r.z < this.z + this.d &&
      r.z + r.d > this.z
    );
  }

  _covers(r) {
    return (
      r.x <= this.x &&
      r.x + r.w >= this.x + this.w &&
      r.z <= this.z &&
      r.z + r.d >= this.z + this.d
    );
  }
}

export default { QuadTreeNode };
