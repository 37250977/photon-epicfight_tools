# Photon 网页版编辑器 - 产品需求文档

## 概述
- **总结**: 创建一个基于 Web 的 Photon 粒子特效编辑器，能够与原生 Java 版 Photon Mod 实现双向文件互操作，确保编辑的粒子效果在双端视觉表现完全一致
- **目的**: 提供一个更轻量、更易使用的跨平台 Photon 粒子特效编辑工具，支持与原生版相同的文件格式和数据结构
- **目标用户**: Minecraft 模组创作者、粒子特效设计师、游戏内容制作者

## 目标
- ✅ 实现完整的 Photon 粒子特效编辑功能（与原生版一致）
- ✅ 支持导入、导出 .fx 和 .fxproj 文件（格式与原生版完全兼容）
- ✅ 粒子效果在网页端与原生 Java 版视觉表现完全一致
- ✅ 所有 NumberFunction 类型（Constant, RandomConstant, Curve, RandomCurve, Color, RandomColor, Gradient, RandomGradient）的实现与原生版功能一致
- ✅ 形状系统的实现与原生版完全一致
- ✅ 所有粒子发射器类型（ParticleEmitter, TrailEmitter, BeamEmitter）的支持

## 非目标 (排除范围)
- ❌ 不实现 Minecraft 游戏内集成（网页版保持独立）
- ❌ 不支持其他粒子特效系统（仅 Photon）
- ❌ 不实现服务器端功能（纯客户端编辑器）

## 背景与上下文
- 原生 Photon 是一个 Minecraft 粒子特效 Mod，使用 Java 编写，基于 LDLib 库
- 原生版使用 NBT（Named Binary Tag）格式保存粒子效果配置
- 当前有一个 HTML/JS 编辑器原型，但存在编码错误和功能不完整的问题
- 目录 `Photon-1.20.1` 包含原生版源码，`LDLib-MultiLoader` 是前置依赖库

## 功能需求
- **FR1**: NBT 数据格式解析与生成
- **FR2**: NumberFunction 系统（8 种类型）
- **FR3**: 粒子编辑器 UI（参数配置面板、资源管理）
- **FR4**: 文件导入导出（.fx, .fxproj）
- **FR5**: 粒子效果实时预览
- **FR6**: 形状系统（Sphere, Hemisphere, Cone, Box, Cylinder, Circle, Edge, Dot）
- **FR7**: 粒子渲染（与原生效果一致）

## 非功能需求
- **NFR1**: 浏览器兼容性（支持最新版 Chrome、Firefox、Edge）
- **NFR2**: 响应式设计
- **NFR3**: 良好的性能（粒子渲染帧率 ≥ 30 fps）

## 约束条件
- **技术约束**: 必须使用 HTML/JavaScript（或 TypeScript）实现，不能依赖 Java
- **业务约束**: 必须完全兼容原生版的文件格式
- **依赖约束**: 只能使用浏览器原生 API 和 Three.js（用于 3D 渲染）

## 假设
- 原生 Photon 源码（Photon-1.20.1）可用作参考实现
- .fxproj 文件示例可用于验证格式正确性
- Three.js 是可用的，能够实现粒子渲染

## 验收标准

### AC1: NBT 解析与生成
- **Given**: 有一个从原生版导出的 .fxproj 文件
- **When**: 网页版编辑器导入该文件
- **Then**: 所有数据能够被正确解析，包括：
  - FXProject 结构
  - 资源（材质、曲线、渐变、网格）
  - 粒子发射器配置
  - NumberFunction 数据
- **Verification**: `programmatic` (解析测试 + 文件验证)

### AC2: 文件导入导出
- **Given**: 有一个原生 Photon 的 .fx 或 .fxproj 文件
- **When**: 在网页版编辑器中进行导入、编辑、导出
- **Then**:
  - 导入后的参数与原生版完全一致
  - 导出的文件能够被原生版正常打开和使用
- **Verification**: `programmatic` (测试导入导出功能)

### AC3: NumberFunction 系统一致
- **Given**: 在网页版和原生版中分别设置相同的 NumberFunction 参数
- **When**: 计算相同的输入值
- **Then**: 双端计算结果完全一致
- **Verification**: `programmatic` (编写测试用例对比计算结果)

### AC4: 形状系统一致
- **Given**: 在网页版和原生版中分别设置相同的形状配置
- **When**: 生成粒子位置和速度
- **Then**: 粒子分布完全一致
- **Verification**: `programmatic` (形状生成测试)

### AC5: 粒子渲染一致
- **Given**: 在网页版和原生版中分别使用相同的配置渲染
- **When**: 观察粒子效果
- **Then**: 视觉表现完全一致
- **Verification**: `human-judgment` (对比截图和实际效果)

### AC6: UI 功能完整
- **Given**: 打开网页版编辑器
- **When**: 使用编辑器的各种功能
- **Then**: 可以创建、编辑、保存粒子效果，功能与原生版一致
- **Verification**: `human-judgment` (功能测试)

## 待解决问题
- [ ] 确认是否有最新的、功能完整的 index.html 备份
- [ ] 明确 Three.js 是否已经在项目中使用
