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

export const drawingDe: Record<keyof typeof drawingEn, string> = {
  'sketch.shape.star': 'Stern',
  'canvas.shape.star': 'Stern',
  'canned.star.name': 'Stern',
  'canned.star.summary': 'Stern · {points} Spitzen · Größe {size} · innen {inner} % · Drehung {rotation}°',
  'canvas.param.starPoints': 'Spitzen (3–50)',
  'canvas.param.starInner': 'Innenradius (%)',
  'canvas.param.ref.star': 'Referenz für die Sternform',
  'canvas.featureDistribution.placeBy': 'Verteilen nach',
  'canvas.featureDistribution.byCount': 'Anzahl der Kopien',
  'canvas.featureDistribution.bySpacing': 'Abstand',
  'canvas.featureDistribution.spacing': 'Abstand',
  'canvas.featureDistribution.error.invalidSpacing': 'Wähle einen Abstand, bei dem mindestens zwei Kopien auf den Pfad passen.',
  'drawing.menu': 'Zeichenwerkzeuge',
  'drawing.menuClose': 'Zeichenwerkzeuge schließen',
  'drawing.close': 'Schließen',
  'drawing.apply': 'Anwenden',
  'drawing.nothing': 'Wähle zuerst Formen aus, die nicht gesperrt sind.',
  'drawing.layers.title': 'Ebenen',
  'drawing.layers.add': 'Ebene hinzufügen',
  'drawing.layers.defaultName': 'Ebene',
  'drawing.layers.none': 'Keine Ebene',
  'drawing.layers.drawOn': 'Auf {name} zeichnen',
  'drawing.layers.show': '{name} einblenden',
  'drawing.layers.hide': '{name} ausblenden',
  'drawing.layers.lock': '{name} sperren',
  'drawing.layers.unlock': '{name} entsperren',
  'drawing.layers.remove': '{name} entfernen, Formen behalten',
  'drawing.layers.name': 'Name der Ebene',
  'drawing.layers.color': 'Farbe von {name}',
  'drawing.layers.moveTo': 'Auswahl verschieben nach',
  'drawing.layers.select.one': '{count} Form auswählen',
  'drawing.layers.select.other': '{count} Formen auswählen',
  'drawing.layers.hint': 'Neue Formen kommen auf die markierte Ebene. Exportierte SVG-Dateien behalten die Ebenen.',
  'drawing.guides.title': 'Hilfslinien',
  'drawing.guides.addVertical': 'Senkrechte hinzufügen',
  'drawing.guides.addHorizontal': 'Waagerechte hinzufügen',
  'drawing.guides.vertical': 'Senkrechte Hilfslinie, X',
  'drawing.guides.horizontal': 'Waagerechte Hilfslinie, Y',
  'drawing.guides.remove': 'Hilfslinie entfernen',
  'drawing.guides.hint': 'Positionen werden vom Nullpunkt aus gemessen. Ziehe eine Hilfslinie, um sie zu verschieben. Bei aktivem Fang rastet das Zeichnen an Hilfslinien ein.',
  'drawing.distort.title': 'Verzerren',
  'drawing.distort.mode': 'Methode',
  'drawing.distort.modeShape': 'Form',
  'drawing.distort.modeLines': 'Linien folgen',
  'drawing.distort.preset': 'Stil',
  'drawing.distort.preset.arch': 'Bogen',
  'drawing.distort.preset.bulge': 'Wölbung',
  'drawing.distort.preset.wave': 'Welle',
  'drawing.distort.preset.taper': 'Verjüngen',
  'drawing.distort.preset.grow': 'Anwachsen',
  'drawing.distort.preset.slant': 'Neigen',
  'drawing.distort.amount': 'Stärke (%)',
  'drawing.distort.hint': 'Ziehe die Punkte in der Zeichnung zur Feinabstimmung. Text und erzeugte Formen werden zu einfachen Umrissen.',
  'drawing.distort.linesHint': 'Die Formen folgen den offenen Linien der Auswahl: auf einer Linie stehend oder zwischen zwei Linien eingepasst.',
  'drawing.distort.linesNeeded': 'Wähle die Formen zusammen mit einer oder zwei offenen Linien aus.',
  'drawing.distort.corner': 'Ecke {number}',
  'drawing.distort.handle': 'Biegepunkt {number}',
  'drawing.smooth.title': 'Umrisse glätten',
  'drawing.smooth.tolerance': 'Größte Abweichung',
  'drawing.smooth.cornerAngle': 'Ecken behalten ab (°)',
  'drawing.smooth.result': 'Aus {before} Teilen werden {after}',
  'drawing.smooth.hint': 'Text und erzeugte Formen werden zu einfachen Umrissen.',
  'drawing.check.title': 'Umrisse prüfen',
  'drawing.check.gap': 'Lücken schließen bis',
  'drawing.check.clean': 'Keine Probleme gefunden.',
  'drawing.check.scopeSelection': 'Die ausgewählten Formen werden geprüft.',
  'drawing.check.scopeAll': 'Alle sichtbaren Formen werden geprüft.',
  'drawing.check.issue.gap': 'Lücke von {size}: {name}',
  'drawing.check.issue.open': 'Offener Umriss: {name}',
  'drawing.check.issue.crossing': 'Schneidet sich selbst: {name}',
  'drawing.check.issue.double': 'Doppelt: {name}',
  'drawing.check.issue.speck': 'Winziges Teil: {name}',
  'drawing.check.repair': '{count} reparieren',
  'drawing.check.more': 'Und {count} weitere.',
  'drawing.check.manual': 'Der Rest muss von Hand bearbeitet werden. Klicke auf einen Eintrag, um ihn auszuwählen.',
}
