# 验证清单：Photon 双端互通

## NBT 序列化系统验证

- [ ] NBT 编解码器支持 byte 类型
- [ ] NBT 编解码器支持 short 类型
- [ ] NBT 编解码器支持 int 类型
- [ ] NBT 编解码器支持 long 类型
- [ ] NBT 编解码器支持 float 类型
- [ ] NBT 编解码器支持 double 类型
- [ ] NBT 编解码器支持 string 类型
- [ ] NBT 编解码器支持 compound 类型
- [ ] NBT 编解码器支持 list 类型
- [ ] Type 注册系统正确映射类型
- [ ] Wrapper 序列化格式与原生一致

## NumberFunction 验证

- [ ] Constant.get() 返回常量值
- [ ] RandomConstant.get() 返回随机值在范围内
- [ ] Curve.get() 曲线采样正确
- [ ] ECBCurves.getCurveY() 三次贝塞尔插值正确
- [ ] RandomCurve.get() 最小/最大插值正确
- [ ] Color.get() 颜色值解析正确
- [ ] RandomColor.get() 随机颜色正确
- [ ] Gradient.get() 多颜色渐变正确
- [ ] RandomGradient.get() 随机渐变正确
- [ ] 所有 NumberFunction 序列化格式与原生一致

## 参数默认值验证

- [ ] startLifetime = 100 (tick)
- [ ] startSpeed = 1
- [ ] startSize = 0.1
- [ ] shape = 'cone'
- [ ] shapeRadius = 0.5
- [ ] shapeAngle = 25
- [ ] shapeArc = 360
- [ ] shapeRadiusThickness = 1
- [ ] shapeScale = 1
- [ ] maxParticles = 2000

## 形状系统验证

### Cone 形状
- [ ] 位置计算：`coneR * cos(theta) * scale`
- [ ] 速度方向：`(0,1,0)` 旋转 `(coneR/radius)*angle` 后归一化
- [ ] 速度缩放：乘以 0.05
- [ ] arc 参数正确应用

### Sphere 形状
- [ ] 位置计算：`sr * sin(theta) * cos(phi) * scale`
- [ ] 速度方向：位置向量归一化
- [ ] 速度缩放：乘以 0.05

### Hemisphere 形状
- [ ] Y 轴范围 [0, r]
- [ ] 速度方向正确

### Box 形状
- [ ] 位置范围 [-r, r] × 2
- [ ] 默认向上方向

### Cylinder 形状
- [ ] 圆周位置正确
- [ ] 高度范围 [-r, r]
- [ ] 向外速度方向

### Circle 形状
- [ ] Z = 0（平面圆）
- [ ] 向外速度方向

### Edge 形状
- [ ] 仅圆周位置
- [ ] 向外速度方向

### Dot 形状
- [ ] 位置 = (0, 0, 0)
- [ ] 速度 = (0, 0, 0)

## 形状旋转验证

- [ ] rotateYXY X 轴旋转正确
- [ ] rotateYXY Y 轴旋转正确
- [ ] rotateYXY Z 轴旋转正确
- [ ] 组合旋转顺序与原生一致

## 导入功能验证

- [ ] 成功导入原生导出的 .fx 文件
- [ ] 所有发射器配置正确解析
- [ ] NumberFunction 数据完整转换
- [ ] 曲线点数据正确解析
- [ ] 颜色/渐变数据正确解析
- [ ] 形状参数正确映射
- [ ] 材质引用正确解析

## 导出功能验证

- [ ] 成功导出为 .fx 文件
- [ ] 文件可被原生编辑器读取
- [ ] 导出文件 Base64 编码正确
- [ ] NBT 结构与原生导出 100% 一致
- [ ] 版本号 (_version) 正确

## .fxproj 项目文件验证

- [ ] 成功解析 .fxproj 文件
- [ ] 资源路径正确解析
- [ ] 主特效和子特效正确加载
- [ ] 资源引用正确映射

## 渲染效果验证

### 透明度混合
- [ ] Additive 模式正确
- [ ] Alpha 混合正确
- [ ] Multiply 模式正确

### 粒子渲染
- [ ] Billboard 模式正确
- [ ] 粒子大小正确应用
- [ ] 粒子颜色正确应用
- [ ] 粒子旋转正确

### 光照和特效
- [ ] Bloom 效果正确
- [ ] 光照计算正确
- [ ] UV 动画正确

## 端到端测试

- [ ] 原生导出 → 网页导入 → 效果一致
- [ ] 网页导出 → 原生导入 → 效果一致
- [ ] 复杂特效（多发射器、曲线、渐变）互通正确
- [ ] Beam 发射器互通正确
- [ ] Trail 发射器互通正确
- [ ] 视觉对比无明显差异

## 性能验证

- [ ] 大文件（100+ 发射器）导入流畅
- [ ] 复杂曲线（1000+ 控制点）渲染正常
- [ ] 内存占用合理
