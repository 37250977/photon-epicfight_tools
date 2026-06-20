# 任务列表：Photon 双端互通实现

## Phase 1: NBT 序列化系统

- [ ] **任务 1.1**: 创建 JavaScript NBT 编解码器
  - 实现 NBTtoJSON 和 JSONtoNBT 转换
  - 支持所有数据类型：byte, short, int, long, float, double, string, compound, list
  - 验证与 Minecraft NBT 格式 100% 兼容

- [ ] **任务 1.2**: 实现 Type 注册系统
  - 参照 Java `NumberFunction.REGISTRY` 实现 JS 版本
  - 实现 `serializeWrapper` 和 `deserializeWrapper`

## Phase 2: NumberFunction 系统

- [ ] **任务 2.1**: 实现 Constant 和 RandomConstant
  - 实现 `get(t, rand)` 方法
  - 确保序列化格式与原生一致

- [ ] **任务 2.2**: 实现 Curve 和 ECBCurves
  - 实现三次贝塞尔曲线采样
  - 实现 `getCurveY(x)` 方法
  - 支持多段曲线拼接
  - 验证数学等价性

- [ ] **任务 2.3**: 实现 RandomCurve
  - 支持最小/最大曲线插值
  - 验证随机性一致性

- [ ] **任务 2.4**: 实现 Color 和 RandomColor
  - 颜色值解析和插值
  - 支持 ARGB 格式

- [ ] **任务 2.5**: 实现 Gradient 和 RandomGradient
  - 多颜色渐变支持
  - alpha 通道处理

## Phase 3: 参数默认值对齐

- [ ] **任务 3.1**: 修正粒子发射器默认配置
  - `startLifetime`: 10 → 100 (tick)
  - `startSpeed`: 5 → 1
  - `startSize`: 0.3 → 0.1
  - 验证与 `ParticleConfig.java` 完全一致

- [ ] **任务 3.2**: 验证所有形状参数默认值
  - shape: sphere → cone
  - shapeRadius: 0.5
  - shapeAngle: 25
  - shapeArc: 360
  - shapeRadiusThickness: 1
  - shapeScale: 1

## Phase 4: 形状系统细节修复

- [ ] **任务 4.1**: 修复 Cone 形状速度计算
  - 验证 `speed.normalize().mul(0.05)` 逻辑
  - 确保旋转顺序正确

- [ ] **任务 4.2**: 修复所有形状的 scale 应用
  - 位置计算应用 `shapeScale`
  - 速度方向计算使用未缩放位置

- [ ] **任务 4.3**: 验证形状旋转（rotateYXY）
  - 确保 X、Y、Z 轴旋转顺序与原生一致

## Phase 5: 导入导出功能

- [ ] **任务 5.1**: 实现 `.fx` 文件导入
  - Base64 解码 → NBT → 项目对象
  - 验证所有字段正确映射

- [ ] **任务 5.2**: 实现 `.fx` 文件导出
  - 项目对象 → NBT → Base64 编码
  - 验证与原生导出格式 100% 一致

- [ ] **任务 5.3**: 实现 `.fxproj` 文件支持
  - 解析资源引用（纹理、材质、曲线、渐变）
  - 验证资源加载逻辑

## Phase 6: 渲染效果对齐

- [ ] **任务 6.1**: 验证透明度混合模式
  - Additive / Alpha / Multiply
  - 与原生渲染效果对比

- [ ] **任务 6.2**: 验证摄像机系统
  - 保持与 Minecraft 视角一致
  - 粒子 billboard 模式

- [ ] **任务 6.3**: 验证光照和 Bloom 效果
  - 确认 bloom 参数正确应用

## Phase 7: 测试验证

- [ ] **任务 7.1**: 单元测试 - NBT 编解码
  - 测试所有数据类型
  - 测试边界情况

- [ ] **任务 7.2**: 单元测试 - NumberFunction
  - 测试所有 8 种类型
  - 验证与原生数学等价

- [ ] **任务 7.3**: 集成测试 - 文件导入导出
  - 使用原生导出的文件测试导入
  - 使用网页版导出测试原生读取

- [ ] **任务 7.4**: 可视化对比测试
  - 截图对比原生和网页版渲染效果
  - 确保视觉上无法区分

## 任务依赖关系

```
任务 1.1 (NBT编解码) 
  ↓
任务 2.1-2.5 (NumberFunction)
  ↓
任务 5.1-5.3 (导入导出)
  ↓
任务 7.3-7.4 (集成测试)

任务 3.1-3.2 可并行
任务 4.1-4.3 可并行
任务 6.1-6.3 可并行
```
