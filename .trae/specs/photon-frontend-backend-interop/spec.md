# Photon 双端互通规格文档

## Why
网页版编辑器需与原生 Photon（Minecraft Mod）实现文件级别的完美兼容，确保特效可在双端自由导入导出且表现完全一致。

## What Changes

### 1. NBT 序列化系统重构
- 实现 JavaScript 端的 NBT 编解码器
- 支持所有 Minecraft NBT 数据类型
- 实现 Type 注册和 Wrapper 机制

### 2. NumberFunction 系统完整实现
- Constant（常量）
- RandomConstant（随机常量）
- Curve（曲线）- 包含 ECBCurves 贝塞尔曲线采样
- RandomCurve（随机曲线）
- Color（颜色）
- RandomColor（随机颜色）
- Gradient（渐变）
- RandomGradient（随机渐变）

### 3. 参数默认值严格对齐
| 参数 | 原生默认值 | 需修改为 |
|------|-----------|---------|
| startLifetime | 100 (tick) | 100 |
| startSpeed | 1 | 1 |
| startSize | 0.1 | 0.1 |
| shape | cone | cone |
| shapeRadius | 0.5 | 0.5 |
| shapeAngle | 25 | 25 |

### 4. 形状系统细节修复
- Cone 形状的速度计算：`speed.normalize().mul(0.05)`
- 所有形状的位置计算正确应用 `shapeScale`
- 保持与原生一致的旋转顺序（rotateYXY）

### 5. 文件格式支持
- `.fx` 文件：单个特效
- `.fxproj` 文件：项目文件（含资源引用）

## Impact
- ** Affected specs**: 粒子发射系统、渲染系统、导入导出系统
- ** Affected code**: `index.html` 的 NBT 编解码、粒子配置、形状计算逻辑

## ADDED Requirements

### Requirement: NBT 序列化器
网页编辑器必须实现完整的 NBT 序列化/反序列化功能，支持与原生 Java NBT 100% 兼容的编解码。

#### Scenario: 导入原生文件
- **WHEN** 用户导入原生 Photon 导出的 `.fx` 文件
- **THEN** 所有参数、曲线、形状配置正确解析，粒子效果与原生完全一致

#### Scenario: 导出为原生兼容文件
- **WHEN** 用户编辑完成后导出为 `.fx` 文件
- **THEN** 文件可被原生 Photon 编辑器正确读取

### Requirement: NumberFunction 曲线采样
所有 NumberFunction 类型必须与原生 Java 实现数学等价。

#### Scenario: Curve 曲线采样
- **WHEN** 粒子系统采样 `Curve.get(t)`
- **THEN** 返回值与原生 `lower + (upper - lower) * curves.getCurveY(t)` 完全一致

### Requirement: 形状发射逻辑
所有形状的位置和速度计算必须与原生 Java 源码数学等价。

#### Scenario: Cone 形状发射
- **WHEN** 使用 Cone 形状发射粒子
- **THEN** 位置 = `(coneR * cos(theta) * scale, 0, coneR * sin(theta) * scale)`
- **AND** 速度方向 = `(0,1,0)` 旋转后归一化并乘以 0.05

## MODIFIED Requirements

### Requirement: 粒子发射器默认配置
**原要求**: 使用简化版默认值
**修改为**: 必须与 `ParticleConfig.java` 默认值 100% 一致

## REMOVED Requirements

### Requirement: 旧版简化配置
**Reason**: 为实现双端互通，必须使用原生默认值
**Migration**: 无需迁移，配置已兼容

## 技术约束

### 时间单位
- 原生使用 tick（1秒 = 20 tick）
- 网页版 duration 使用秒
- 转换公式：`duration_ticks = duration_seconds * 20`

### 随机数一致性
- memRandom 模式：相同 seed 和 key 产生相同随机数
- 必须在粒子生命周期内保持一致性
