/**
 * Copyright 2026 Franja (Frank) Povazanj
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { drawingEn } from '../en/drawing'

export const drawingZhCN: Record<keyof typeof drawingEn, string> = {
  'sketch.shape.star': '星形',
  'canvas.shape.star': '星形',
  'canned.star.name': '星形',
  'canned.star.summary': '星形 · {points} 个角 · 尺寸 {size} · 内径 {inner}% · 旋转 {rotation}°',
  'canvas.param.starPoints': '角数 (3-50)',
  'canvas.param.starInner': '内半径 (%)',
  'canvas.param.ref.star': '星形参考图',
  'canvas.featureDistribution.placeBy': '排列方式',
  'canvas.featureDistribution.byCount': '副本数量',
  'canvas.featureDistribution.bySpacing': '间距',
  'canvas.featureDistribution.spacing': '间距',
  'canvas.featureDistribution.error.invalidSpacing': '请设置能在路径上放下至少两个副本的间距。',
  'drawing.menu': '绘图工具',
  'drawing.menuClose': '关闭绘图工具',
  'drawing.close': '关闭',
  'drawing.apply': '应用',
  'drawing.nothing': '请先选择未锁定的形状。',
  'drawing.layers.title': '图层',
  'drawing.layers.add': '添加图层',
  'drawing.layers.defaultName': '图层',
  'drawing.layers.none': '无图层',
  'drawing.layers.drawOn': '在{name}上绘制',
  'drawing.layers.show': '显示{name}',
  'drawing.layers.hide': '隐藏{name}',
  'drawing.layers.lock': '锁定{name}',
  'drawing.layers.unlock': '解锁{name}',
  'drawing.layers.remove': '移除{name}并保留其形状',
  'drawing.layers.name': '图层名称',
  'drawing.layers.color': '{name}的颜色',
  'drawing.layers.moveTo': '将所选移至',
  'drawing.layers.select.one': '选择 {count} 个形状',
  'drawing.layers.select.other': '选择 {count} 个形状',
  'drawing.layers.hint': '新形状会加入选中的图层。导出的 SVG 文件会保留图层。',
  'drawing.guides.title': '参考线',
  'drawing.guides.addVertical': '添加垂直线',
  'drawing.guides.addHorizontal': '添加水平线',
  'drawing.guides.vertical': '垂直参考线 X',
  'drawing.guides.horizontal': '水平参考线 Y',
  'drawing.guides.remove': '移除参考线',
  'drawing.guides.hint': '位置从原点量起。拖动参考线即可移动；开启捕捉后，绘图会吸附到参考线。',
  'drawing.distort.title': '变形',
  'drawing.distort.mode': '方法',
  'drawing.distort.modeShape': '形状',
  'drawing.distort.modeLines': '沿线条',
  'drawing.distort.preset': '样式',
  'drawing.distort.preset.arch': '拱形',
  'drawing.distort.preset.bulge': '鼓起',
  'drawing.distort.preset.wave': '波浪',
  'drawing.distort.preset.taper': '收窄',
  'drawing.distort.preset.grow': '渐大',
  'drawing.distort.preset.slant': '倾斜',
  'drawing.distort.amount': '程度 (%)',
  'drawing.distort.hint': '拖动图中的圆点进行微调。文字和生成的形状会变成普通轮廓。',
  'drawing.distort.linesHint': '形状会沿所选的开放线条变形：放在一条线上，或填入两条线之间。',
  'drawing.distort.linesNeeded': '请将形状与一条或两条开放线条一起选中。',
  'drawing.distort.corner': '角点 {number}',
  'drawing.distort.handle': '弯曲控制点 {number}',
  'drawing.smooth.title': '平滑轮廓',
  'drawing.smooth.tolerance': '最大偏移',
  'drawing.smooth.cornerAngle': '保留大于此角度的拐角 (°)',
  'drawing.smooth.result': '{before} 段变为 {after} 段',
  'drawing.smooth.hint': '文字和生成的形状会变成普通轮廓。',
  'drawing.check.title': '检查轮廓',
  'drawing.check.gap': '闭合不超过此值的缺口',
  'drawing.check.clean': '未发现问题。',
  'drawing.check.scopeSelection': '正在检查所选形状。',
  'drawing.check.scopeAll': '正在检查所有可见形状。',
  'drawing.check.issue.gap': '缺口 {size}：{name}',
  'drawing.check.issue.open': '开放轮廓：{name}',
  'drawing.check.issue.crossing': '自身相交：{name}',
  'drawing.check.issue.double': '重复：{name}',
  'drawing.check.issue.speck': '微小线段：{name}',
  'drawing.check.repair': '修复 {count} 处',
  'drawing.check.more': '还有 {count} 处。',
  'drawing.check.manual': '其余需要手动修改。点击某一项即可选中。',
}
