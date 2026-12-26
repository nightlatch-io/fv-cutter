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

/**
 * The error page points to FV cutter, not to the program it was built from.
 *
 * Run with: npx tsx src/components/errorFormat.test.ts
 */

import { RELEASES_URL, SITE_URL } from '../projectLinks'
import { renderErrorHTML } from './errorFormat'

const html = renderErrorHTML(new Error('broken <part>'))
const links = [...html.matchAll(/href="([^"]*)"/g)].map(([, url]) => url)
if (links.join() !== [RELEASES_URL, SITE_URL].join()) throw new Error(`FAIL: links are ${links.join()}`)
if (!html.includes('broken &lt;part&gt;')) throw new Error('FAIL: the error text is escaped')

console.log('errorFormat.test.ts: all tests passed')
