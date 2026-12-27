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

export const drawingFr: Record<keyof typeof drawingEn, string> = {
  'sketch.shape.star': 'étoile',
  'canvas.shape.star': 'Étoile',
  'canned.star.name': 'étoile',
  'canned.star.summary': 'Étoile · {points} branches · taille {size} · intérieur {inner} % · rotation {rotation}°',
  'canvas.param.starPoints': 'Branches (3-50)',
  'canvas.param.starInner': 'Rayon intérieur (%)',
  'canvas.param.ref.star': 'Référence de la forme en étoile',
  'canvas.featureDistribution.placeBy': 'Répartir par',
  'canvas.featureDistribution.byCount': 'Nombre de copies',
  'canvas.featureDistribution.bySpacing': 'Espacement',
  'canvas.featureDistribution.spacing': 'Espacement',
  'canvas.featureDistribution.error.invalidSpacing': 'Indiquez un espacement qui laisse la place à au moins deux copies sur le tracé.',
  'drawing.menu': 'Outils de dessin',
  'drawing.menuClose': 'Fermer les outils de dessin',
  'drawing.close': 'Fermer',
  'drawing.apply': 'Appliquer',
  'drawing.nothing': 'Sélectionnez d’abord des formes non verrouillées.',
  'drawing.layers.title': 'Calques',
  'drawing.layers.add': 'Ajouter un calque',
  'drawing.layers.defaultName': 'Calque',
  'drawing.layers.none': 'Aucun calque',
  'drawing.layers.drawOn': 'Dessiner sur {name}',
  'drawing.layers.show': 'Afficher {name}',
  'drawing.layers.hide': 'Masquer {name}',
  'drawing.layers.lock': 'Verrouiller {name}',
  'drawing.layers.unlock': 'Déverrouiller {name}',
  'drawing.layers.remove': 'Supprimer {name} en gardant ses formes',
  'drawing.layers.name': 'Nom du calque',
  'drawing.layers.color': 'Couleur de {name}',
  'drawing.layers.moveTo': 'Déplacer la sélection vers',
  'drawing.layers.select.one': 'Sélectionner {count} forme',
  'drawing.layers.select.other': 'Sélectionner {count} formes',
  'drawing.layers.hint': 'Les nouvelles formes vont sur le calque coché. Les fichiers SVG exportés gardent les calques.',
  'drawing.guides.title': 'Repères',
  'drawing.guides.addVertical': 'Ajouter un vertical',
  'drawing.guides.addHorizontal': 'Ajouter un horizontal',
  'drawing.guides.vertical': 'Repère vertical, X',
  'drawing.guides.horizontal': 'Repère horizontal, Y',
  'drawing.guides.remove': 'Supprimer le repère',
  'drawing.guides.hint': 'Les positions sont mesurées depuis l’origine. Faites glisser un repère pour le déplacer\u00A0; le dessin s’y accroche quand l’accrochage est actif.',
  'drawing.distort.title': 'Déformer',
  'drawing.distort.mode': 'Méthode',
  'drawing.distort.modeShape': 'Forme',
  'drawing.distort.modeLines': 'Suivre des lignes',
  'drawing.distort.preset': 'Style',
  'drawing.distort.preset.arch': 'Arche',
  'drawing.distort.preset.bulge': 'Renflement',
  'drawing.distort.preset.wave': 'Vague',
  'drawing.distort.preset.taper': 'Rétrécir',
  'drawing.distort.preset.grow': 'Agrandir',
  'drawing.distort.preset.slant': 'Incliner',
  'drawing.distort.amount': 'Intensité (%)',
  'drawing.distort.hint': 'Faites glisser les points du dessin pour ajuster. Le texte et les formes générées deviennent de simples contours.',
  'drawing.distort.linesHint': 'Les formes suivent les lignes ouvertes de la sélection\u00A0: posées sur une ligne ou ajustées entre deux.',
  'drawing.distort.linesNeeded': 'Sélectionnez les formes avec une ou deux lignes ouvertes.',
  'drawing.distort.corner': 'Coin {number}',
  'drawing.distort.handle': 'Poignée de courbure {number}',
  'drawing.smooth.title': 'Lisser les contours',
  'drawing.smooth.tolerance': 'Écart maximal',
  'drawing.smooth.cornerAngle': 'Garder les coins de plus de (°)',
  'drawing.smooth.result': '{before} segments deviennent {after}',
  'drawing.smooth.hint': 'Le texte et les formes générées deviennent de simples contours.',
  'drawing.check.title': 'Vérifier les contours',
  'drawing.check.gap': 'Fermer les écarts jusqu’à',
  'drawing.check.clean': 'Aucun problème trouvé.',
  'drawing.check.scopeSelection': 'Vérification des formes sélectionnées.',
  'drawing.check.scopeAll': 'Vérification de toutes les formes visibles.',
  'drawing.check.issue.gap': 'Écart de {size}\u00A0: {name}',
  'drawing.check.issue.open': 'Contour ouvert\u00A0: {name}',
  'drawing.check.issue.crossing': 'Se croise lui-même\u00A0: {name}',
  'drawing.check.issue.double': 'Doublon\u00A0: {name}',
  'drawing.check.issue.speck': 'Segment minuscule\u00A0: {name}',
  'drawing.check.repair': 'Réparer {count}',
  'drawing.check.more': 'Et {count} de plus.',
  'drawing.check.manual': 'Le reste doit être corrigé à la main. Cliquez sur un élément pour le sélectionner.',
}
