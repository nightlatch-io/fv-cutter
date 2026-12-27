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

export const drawingEs: Record<keyof typeof drawingEn, string> = {
  'sketch.shape.star': 'estrella',
  'canvas.shape.star': 'Estrella',
  'canned.star.name': 'estrella',
  'canned.star.summary': 'Estrella · {points} puntas · tamaño {size} · interior {inner} % · giro {rotation}°',
  'canvas.param.starPoints': 'Puntas (3-50)',
  'canvas.param.starInner': 'Radio interior (%)',
  'canvas.param.ref.star': 'Referencia de la forma de estrella',
  'canvas.featureDistribution.placeBy': 'Colocar por',
  'canvas.featureDistribution.byCount': 'Número de copias',
  'canvas.featureDistribution.bySpacing': 'Separación',
  'canvas.featureDistribution.spacing': 'Separación',
  'canvas.featureDistribution.error.invalidSpacing': 'Indica una separación en la que quepan al menos dos copias en el trazado.',
  'drawing.menu': 'Herramientas de dibujo',
  'drawing.menuClose': 'Cerrar herramientas de dibujo',
  'drawing.close': 'Cerrar',
  'drawing.apply': 'Aplicar',
  'drawing.nothing': 'Primero selecciona formas que no estén bloqueadas.',
  'drawing.layers.title': 'Capas',
  'drawing.layers.add': 'Añadir capa',
  'drawing.layers.defaultName': 'Capa',
  'drawing.layers.none': 'Sin capa',
  'drawing.layers.drawOn': 'Dibujar en {name}',
  'drawing.layers.show': 'Mostrar {name}',
  'drawing.layers.hide': 'Ocultar {name}',
  'drawing.layers.lock': 'Bloquear {name}',
  'drawing.layers.unlock': 'Desbloquear {name}',
  'drawing.layers.remove': 'Quitar {name} y conservar sus formas',
  'drawing.layers.name': 'Nombre de la capa',
  'drawing.layers.color': 'Color de {name}',
  'drawing.layers.moveTo': 'Mover la selección a',
  'drawing.layers.select.one': 'Seleccionar {count} forma',
  'drawing.layers.select.other': 'Seleccionar {count} formas',
  'drawing.layers.hint': 'Las formas nuevas van a la capa marcada. Los archivos SVG exportados conservan las capas.',
  'drawing.guides.title': 'Guías',
  'drawing.guides.addVertical': 'Añadir vertical',
  'drawing.guides.addHorizontal': 'Añadir horizontal',
  'drawing.guides.vertical': 'Guía vertical, X',
  'drawing.guides.horizontal': 'Guía horizontal, Y',
  'drawing.guides.remove': 'Quitar guía',
  'drawing.guides.hint': 'Las posiciones se miden desde el origen. Arrastra una guía para moverla; el dibujo se ajusta a las guías cuando el ajuste está activado.',
  'drawing.distort.title': 'Distorsionar',
  'drawing.distort.mode': 'Método',
  'drawing.distort.modeShape': 'Forma',
  'drawing.distort.modeLines': 'Seguir líneas',
  'drawing.distort.preset': 'Estilo',
  'drawing.distort.preset.arch': 'Arco',
  'drawing.distort.preset.bulge': 'Abombado',
  'drawing.distort.preset.wave': 'Onda',
  'drawing.distort.preset.taper': 'Estrechar',
  'drawing.distort.preset.grow': 'Crecer',
  'drawing.distort.preset.slant': 'Inclinar',
  'drawing.distort.amount': 'Cantidad (%)',
  'drawing.distort.hint': 'Arrastra los puntos del dibujo para afinar. El texto y las formas generadas pasan a ser contornos simples.',
  'drawing.distort.linesHint': 'Las formas siguen las líneas abiertas de la selección: se apoyan en una línea o se ajustan entre dos.',
  'drawing.distort.linesNeeded': 'Selecciona las formas junto con una o dos líneas abiertas.',
  'drawing.distort.corner': 'Esquina {number}',
  'drawing.distort.handle': 'Tirador de curva {number}',
  'drawing.smooth.title': 'Suavizar contornos',
  'drawing.smooth.tolerance': 'Desviación máxima',
  'drawing.smooth.cornerAngle': 'Conservar esquinas de más de (°)',
  'drawing.smooth.result': '{before} tramos pasan a ser {after}',
  'drawing.smooth.hint': 'El texto y las formas generadas pasan a ser contornos simples.',
  'drawing.check.title': 'Revisar contornos',
  'drawing.check.gap': 'Cerrar huecos de hasta',
  'drawing.check.clean': 'No se encontraron problemas.',
  'drawing.check.scopeSelection': 'Revisando las formas seleccionadas.',
  'drawing.check.scopeAll': 'Revisando todas las formas visibles.',
  'drawing.check.issue.gap': 'Hueco de {size}: {name}',
  'drawing.check.issue.open': 'Contorno abierto: {name}',
  'drawing.check.issue.crossing': 'Se cruza consigo mismo: {name}',
  'drawing.check.issue.double': 'Duplicado: {name}',
  'drawing.check.issue.speck': 'Tramo diminuto: {name}',
  'drawing.check.repair': 'Reparar {count}',
  'drawing.check.more': 'Y {count} más.',
  'drawing.check.manual': 'El resto debe corregirse a mano. Haz clic en uno para seleccionarlo.',
}
