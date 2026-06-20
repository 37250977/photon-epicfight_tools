# Photon 网页版编辑器 - 任务分解与优先级规划

## [ ] 任务 1: 项目初始化与架构规划
- **优先级**: P0
- **依赖**: None
- **描述**: 
  - 分析现有代码的结构
  - 确定项目架构（HTML + JavaScript + Three.js）
  - 准备开发环境
- **验收标准**: AC1, AC6
- **测试要求**:
  - `human-judgment`: 确认项目架构合理清晰
- **备注**: 先检查是否有可用的完整备份

## [ ] 任务 2: NBT 数据格式解析与序列化
- **优先级**: P0
- **依赖**: 任务 1
- **描述**: 
  - 实现 NBT 格式解析（支持原生 Photon 导出的格式）
  - 实现 NBT 格式序列化（生成与原生兼容的文件）
  - 实现 Base64 编解码（用于导入/导出）
- **验收标准**: AC1, AC2
- **测试要求**:
  - `programmatic`: 解析示例 fxproj 文件并验证结构
  - `programmatic`: 生成 NBT 数据后再解析回去验证一致性
- **备注**: 参考原生 Java 代码的实现

## [ ] 任务 3: NumberFunction 系统实现
- **优先级**: P0
- **依赖**: 任务 2
- **描述**: 
  - 实现 NumberFunctionBase 基类
  - 实现 8 种 NumberFunction 类型：Constant, RandomConstant, Curve, RandomCurve, Color, RandomColor, Gradient, RandomGradient
  - 实现 BezierCurve2D 和 ECBCurves 曲线数学
  - 确保计算结果与原生 Java 版完全一致
- **验收标准**: AC3
- **测试要求**:
  - `programmatic`: 每种 NumberFunction 类型的测试用例
  - `programmatic`: 与原生 Java 实现的计算结果对比测试
- **备注**: 这是关键部分，必须确保数学计算100%一致

## [ ] 任务 4: 形状系统实现
- **优先级**: P0
- **依赖**: 任务 3
- **描述**: 
  - 实现所有形状的数学计算：Sphere, Hemisphere, Cone, Box, Cylinder, Circle, Edge, Dot
  - 确保粒子位置和速度生成与原生版完全一致
- **验收标准**: AC4
- **测试要求**:
  - `programmatic`: 每种形状生成测试，验证粒子分布一致性
- **备注**: 仔细检查原生代码的数学公式，特别是 Hemisphere 形状

## [ ] 任务 5: 粒子渲染系统（基于 Three.js）
- **优先级**: P1
- **依赖**: 任务 4
- **描述**: 
  - 使用 Three.js 实现 3D 场景
  - 实现粒子渲染（支持不同材质、颜色、形状）
  - 实现 Bloom 特效
- **验收标准**: AC5
- **测试要求**:
  - `human-judgment`: 粒子渲染效果与原生版视觉一致
- **备注**: 重点是视觉一致性

## [ ] 任务 6: 编辑器 UI 实现
- **优先级**: P1
- **依赖**: 任务 2, 任务 4
- **描述**: 
  - 修复现有 UI 的乱码问题
  - 实现参数配置面板
  - 实现资源管理面板（材质、曲线、渐变、网格）
  - 实现文件导入导出功能
- **验收标准**: AC6
- **测试要求**:
  - `human-judgment`: 功能完整，UI 可用
- **备注**: 优先确保 UI 没有乱码

## [ ] 任务 7: 完整集成与测试
- **优先级**: P0
- **依赖**: 任务 5, 任务 6
- **描述**: 
  - 集成所有组件
  - 完整的功能测试
  - 性能优化
- **验收标准**: AC1, AC2, AC3, AC4, AC5, AC6
- **测试要求**:
  - `programmatic`: 完整的集成测试
  - `human-judgment`: 全功能验证
