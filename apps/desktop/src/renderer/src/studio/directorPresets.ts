// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { tStudio, type UILanguage } from '../i18nStudio'

export type DirectorPresetCategory = 'character' | 'style' | 'palette' | 'composition' | 'rhythm' | 'camera'

export interface DirectorPresetCard {
  id: string
  category: DirectorPresetCategory
  name: string
  description: string
  promptSnippet: string
  tags: string[]
  swatchColors?: string[]
}

const splitTags = (raw: string): string[] => raw.split('|').filter(Boolean)

export function getDirectorPresetTabs(lang?: UILanguage): Array<{ id: DirectorPresetCategory; label: string }> {
  return [
    { id: 'character', label: tStudio(lang, 'presetTabCharacter') },
    { id: 'style', label: tStudio(lang, 'presetTabStyle') },
    { id: 'palette', label: tStudio(lang, 'presetTabPalette') },
    { id: 'composition', label: tStudio(lang, 'presetTabComposition') },
    { id: 'rhythm', label: tStudio(lang, 'presetTabRhythm') },
    { id: 'camera', label: tStudio(lang, 'presetTabCamera') }
  ]
}

export const DIRECTOR_PRESET_TABS = getDirectorPresetTabs('en')

export function getDirectorPresetCards(lang?: UILanguage): DirectorPresetCard[] {
  return [
    // 1. Character
    {
      id: 'char-detective-coat',
      category: 'character',
      name: tStudio(lang, 'presetCharDetectiveName'),
      description: tStudio(lang, 'presetCharDetectiveDesc'),
      promptSnippet:
        'East Asian man in his late 20s, tailored charcoal coat over crisp knit collar, clean matte skin texture, calm focused gaze',
      tags: splitTags(tStudio(lang, 'presetCharDetectiveTags'))
    },
    {
      id: 'char-sunlit-creator',
      category: 'character',
      name: tStudio(lang, 'presetCharSunlitName'),
      description: tStudio(lang, 'presetCharSunlitDesc'),
      promptSnippet:
        'Cheerful young East Asian creator wearing light beige linen overshirt, natural matte complexion, relaxed genuine smile',
      tags: splitTags(tStudio(lang, 'presetCharSunlitTags'))
    },
    {
      id: 'char-guofeng-swordsman',
      category: 'character',
      name: tStudio(lang, 'presetCharGuofengName'),
      description: tStudio(lang, 'presetCharGuofengDesc'),
      promptSnippet:
        'East Asian martial hero in dark indigo embroidered robe with subtle bronze shoulder guard, tied high hair bun, steady composed gaze',
      tags: splitTags(tStudio(lang, 'presetCharGuofengTags'))
    },
    {
      id: 'char-vocalist-stage',
      category: 'character',
      name: tStudio(lang, 'presetCharVocalistName'),
      description: tStudio(lang, 'presetCharVocalistDesc'),
      promptSnippet:
        'Lead vocalist in muted slate jacket holding brushed chrome handheld microphone in foreground, subtle hair movement',
      tags: splitTags(tStudio(lang, 'presetCharVocalistTags'))
    },
    {
      id: 'char-lifelike-natural',
      category: 'character',
      name: tStudio(lang, 'presetCharLifelikeName'),
      description: tStudio(lang, 'presetCharLifelikeDesc'),
      promptSnippet:
        'medium close-up candid portrait from chest up with natural headroom, 23-year-old adult East Asian woman wearing a relaxed off-white knit cardigan over a casual cotton tee, semi-matte natural skin following facial curvature, tiny visible pores on the nose wings, subtle peach fuzz along jawline, restrained pinpoint sheen solely on nose tip and forehead center while cheeks stay matte, delicate lip lines, subtle facial asymmetry, asymmetric rectangular catchlights inside radial irises',
      tags: splitTags(tStudio(lang, 'presetCharLifelikeTags'))
    },
    {
      id: 'char-lifelike-mature',
      category: 'character',
      name: tStudio(lang, 'presetCharMatureName'),
      description: tStudio(lang, 'presetCharMatureDesc'),
      promptSnippet:
        '36-year-old poised East Asian woman with refined bone structure, subtle faint crow-feet laugh lines and very light nasolabial lines, matte velvet natural skin, composed unhurried gaze, silk shirt or draped cashmere coat with warm side light',
      tags: splitTags(tStudio(lang, 'presetCharMatureTags'))
    },

    // 2. Style
    {
      id: 'style-clean-cinema',
      category: 'style',
      name: tStudio(lang, 'presetStyleCinemaName'),
      description: tStudio(lang, 'presetStyleCinemaDesc'),
      promptSnippet:
        '35mm cinema still, soft diffused natural daylight at 5600K, gentle shadow transition, fine organic film grain, matte skin tone',
      tags: splitTags(tStudio(lang, 'presetStyleCinemaTags'))
    },
    {
      id: 'style-donghua-ink',
      category: 'style',
      name: tStudio(lang, 'presetStyleDonghuaName'),
      description: tStudio(lang, 'presetStyleDonghuaDesc'),
      promptSnippet:
        'high-craft Chinese animated film style, crisp brush ink contours, delicate painterly shading, clear luminous daylight sky',
      tags: splitTags(tStudio(lang, 'presetStyleDonghuaTags'))
    },
    {
      id: 'style-stage-followspot',
      category: 'style',
      name: tStudio(lang, 'presetStyleStageName'),
      description: tStudio(lang, 'presetStyleStageDesc'),
      promptSnippet:
        'concert stage lit by clean 5000K top followspot over muted Morandi slate backdrop, soft atmospheric haze, crisp subject edge',
      tags: splitTags(tStudio(lang, 'presetStyleStageTags'))
    },
    {
      id: 'style-tabletop-commercial',
      category: 'style',
      name: tStudio(lang, 'presetStyleTabletopName'),
      description: tStudio(lang, 'presetStyleTabletopDesc'),
      promptSnippet:
        'clean commercial studio softbox lighting, subtle architectural shadows on warm oak surface, razor-sharp material finish',
      tags: splitTags(tStudio(lang, 'presetStyleTabletopTags'))
    },
    {
      id: 'style-lifelike-m8-day',
      category: 'style',
      name: tStudio(lang, 'presetStyleLifelikeM8Name'),
      description: tStudio(lang, 'presetStyleLifelikeM8Desc'),
      promptSnippet:
        'candid straight-out-of-camera 35mm documentary snapshot, caught mid-moment turning toward a friend calling off-camera, one elbow resting on a table with supporting shoulder relaxed and dropped lower, north-facing overcast window daylight, Kodak Portra 400 tone, fine organic grain, wispy flyaway hairs, unretouched everyday authenticity',
      tags: splitTags(tStudio(lang, 'presetStyleLifelikeM8Tags'))
    },
    {
      id: 'style-ccd-night-flash',
      category: 'style',
      name: tStudio(lang, 'presetStyleCcdNightName'),
      description: tStudio(lang, 'presetStyleCcdNightDesc'),
      promptSnippet:
        '9:16 unposed candid compact-camera portrait in vintage CCD lo-fi aesthetic, slightly low tilted off-center angle (+7 degrees), upper eyelids resting softly over top fifth of irises, soft lips barely parted 2mm, near-axis digicam flash with localized +0.6 EV highlight bloom, dreamy low-res haze, pronounced high-ISO CCD grain and mild handheld slow-shutter blur, zero plastic airbrushing',
      tags: splitTags(tStudio(lang, 'presetStyleCcdNightTags'))
    },
    {
      id: 'style-iphone-proraw',
      category: 'style',
      name: tStudio(lang, 'presetStyleIphoneProRawName'),
      description: tStudio(lang, 'presetStyleIphoneProRawDesc'),
      promptSnippet:
        'RAW unedited iPhone 15 Pro 24mm candid snapshot, Apple ProRAW Smart HDR and Deep Fusion, subtle digital sensor noise, faint compression artifacts, slightly imperfect framing, lived-in everyday background, accidental realism, casual unposed posture',
      tags: splitTags(tStudio(lang, 'presetStyleIphoneProRawTags'))
    },

    // 3. Palette
    {
      id: 'palette-warm-morning',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteMorningName'),
      description: tStudio(lang, 'presetPaletteMorningDesc'),
      promptSnippet:
        'warm morning ivory, sunlit pale oak, and muted sage green color palette with balanced highlight roll-off',
      tags: splitTags(tStudio(lang, 'presetPaletteMorningTags')),
      swatchColors: ['#f4efe6', '#d8b98a', '#97a796', '#3c4347']
    },
    {
      id: 'palette-morandi-slate',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteMorandiName'),
      description: tStudio(lang, 'presetPaletteMorandiDesc'),
      promptSnippet:
        'muted Morandi slate blue, cool silver mist, and gentle warm gold accent highlights, restrained cinema saturation',
      tags: splitTags(tStudio(lang, 'presetPaletteMorandiTags')),
      swatchColors: ['#222c38', '#4f6272', '#b7c4cf', '#d7b377']
    },
    {
      id: 'palette-ink-vermilion',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteInkName'),
      description: tStudio(lang, 'presetPaletteInkDesc'),
      promptSnippet:
        'deep indigo ink, weathered stone gray, and restrained vermilion and antique bronze accents',
      tags: splitTags(tStudio(lang, 'presetPaletteInkTags')),
      swatchColors: ['#1b2330', '#4d5d6b', '#a83c32', '#c99b52']
    },
    {
      id: 'palette-nordic-daylight',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteNordicName'),
      description: tStudio(lang, 'presetPaletteNordicDesc'),
      promptSnippet:
        'crisp overcast daylight, sky-blue window reflections, clean off-white plaster, and soft slate shadows',
      tags: splitTags(tStudio(lang, 'presetPaletteNordicTags')),
      swatchColors: ['#eef3f7', '#89a7bd', '#47596b', '#1c232b']
    },
    {
      id: 'palette-ccd-izakaya',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteIzakayaName'),
      description: tStudio(lang, 'presetPaletteIzakayaDesc'),
      promptSnippet:
        'warm tungsten paper lantern glow, dark wood bar counter, burgundy velvet accent, soft amber halation and rich vintage shadow grain',
      tags: splitTags(tStudio(lang, 'presetPaletteIzakayaTags')),
      swatchColors: ['#1e1612', '#6d1f2e', '#e89b48', '#f2d9c2']
    },
    {
      id: 'palette-ccd-subway',
      category: 'palette',
      name: tStudio(lang, 'presetPaletteSubwayName'),
      description: tStudio(lang, 'presetPaletteSubwayDesc'),
      promptSnippet:
        'late-night cool greenish fluorescent subway lighting, brushed stainless steel reflections, grainy cyan-tinted shadows and crisp near-axis flash highlights',
      tags: splitTags(tStudio(lang, 'presetPaletteSubwayTags')),
      swatchColors: ['#121d1c', '#4d6b66', '#b8cec9', '#e8ecef']
    },

    // 4. Composition
    {
      id: 'comp-foreground-mcu',
      category: 'composition',
      name: tStudio(lang, 'presetCompForegroundName'),
      description: tStudio(lang, 'presetCompForegroundDesc'),
      promptSnippet:
        'lead subject framed in foreground medium close-up anchoring visual center while supporting figures interact softly in blurred background depth',
      tags: splitTags(tStudio(lang, 'presetCompForegroundTags'))
    },
    {
      id: 'comp-vertical-rule-thirds',
      category: 'composition',
      name: tStudio(lang, 'presetCompVerticalName'),
      description: tStudio(lang, 'presetCompVerticalDesc'),
      promptSnippet:
        'vertical 9:16 rule-of-thirds composition, eyes positioned cleanly near upper third line leaving open lower margin for subtitles',
      tags: splitTags(tStudio(lang, 'presetCompVerticalTags'))
    },
    {
      id: 'comp-ots-dialogue',
      category: 'composition',
      name: tStudio(lang, 'presetCompOtsName'),
      description: tStudio(lang, 'presetCompOtsDesc'),
      promptSnippet:
        'over-the-shoulder reverse framing with softly defocused foreground shoulder framing opponent across shallow depth of field',
      tags: splitTags(tStudio(lang, 'presetCompOtsTags'))
    },
    {
      id: 'comp-wide-architecture',
      category: 'composition',
      name: tStudio(lang, 'presetCompWideName'),
      description: tStudio(lang, 'presetCompWideDesc'),
      promptSnippet:
        'wide architectural establishing framing with clear leading lines, balanced doorway and window landmarks across the set',
      tags: splitTags(tStudio(lang, 'presetCompWideTags'))
    },

    // 5. Rhythm
    {
      id: 'rhythm-hook-2s',
      category: 'rhythm',
      name: tStudio(lang, 'presetRhythmHookName'),
      description: tStudio(lang, 'presetRhythmHookDesc'),
      promptSnippet:
        'immediate decisive gesture starting from frame one with continuous natural body weight shift and clean follow-through motion',
      tags: splitTags(tStudio(lang, 'presetRhythmHookTags'))
    },
    {
      id: 'rhythm-eye-then-speak',
      category: 'rhythm',
      name: tStudio(lang, 'presetRhythmEyeName'),
      description: tStudio(lang, 'presetRhythmEyeDesc'),
      promptSnippet:
        'eyes flick quickly toward the target first, slight calm breath lifts shoulders before speaking naturally with understated hand gesture',
      tags: splitTags(tStudio(lang, 'presetRhythmEyeTags'))
    },
    {
      id: 'rhythm-wind-cloth-ambient',
      category: 'rhythm',
      name: tStudio(lang, 'presetRhythmWindName'),
      description: tStudio(lang, 'presetRhythmWindDesc'),
      promptSnippet:
        'gentle breeze lifting loose hair strands and fabric edge smoothly across frame, quiet natural room ambience',
      tags: splitTags(tStudio(lang, 'presetRhythmWindTags'))
    },
    {
      id: 'rhythm-continuous-action-end',
      category: 'rhythm',
      name: tStudio(lang, 'presetRhythmEndName'),
      description: tStudio(lang, 'presetRhythmEndDesc'),
      promptSnippet:
        'fluid continuous movement carrying momentum cleanly into the final second without abrupt pause',
      tags: splitTags(tStudio(lang, 'presetRhythmEndTags'))
    },

    // 6. Camera
    {
      id: 'cam-dolly-in-35',
      category: 'camera',
      name: tStudio(lang, 'presetCamDollyName'),
      description: tStudio(lang, 'presetCamDollyDesc'),
      promptSnippet:
        'smooth slow dolly-in on 35mm cinema lens toward subject with natural edge perspective parallax',
      tags: splitTags(tStudio(lang, 'presetCamDollyTags'))
    },
    {
      id: 'cam-handheld-50',
      category: 'camera',
      name: tStudio(lang, 'presetCamHandheldName'),
      description: tStudio(lang, 'presetCamHandheldDesc'),
      promptSnippet:
        'natural breathing handheld 50mm lens tracking subtly with subject movement, crisp sharp focus on eyes',
      tags: splitTags(tStudio(lang, 'presetCamHandheldTags'))
    },
    {
      id: 'cam-orbit-stage',
      category: 'camera',
      name: tStudio(lang, 'presetCamOrbitName'),
      description: tStudio(lang, 'presetCamOrbitDesc'),
      promptSnippet:
        'fluid Steadicam lateral arc orbiting smoothly around subject, maintaining foreground-to-background depth separation',
      tags: splitTags(tStudio(lang, 'presetCamOrbitTags'))
    },
    {
      id: 'cam-macro-rack-focus',
      category: 'camera',
      name: tStudio(lang, 'presetCamRackName'),
      description: tStudio(lang, 'presetCamRackDesc'),
      promptSnippet:
        '85mm shallow depth-of-field rack focus shifting cleanly from foreground edge onto crisp sharp main subject',
      tags: splitTags(tStudio(lang, 'presetCamRackTags'))
    }
  ]
}

export const DIRECTOR_PRESET_CARDS: DirectorPresetCard[] = getDirectorPresetCards('en')

/** Appends a preset prompt snippet idempotently without duplicating existing text. */
export function appendPresetSnippet(currentPrompt: string, snippet: string): string {
  const cleanSnippet = snippet.trim().replace(/[.,;]+$/, '')
  if (!cleanSnippet) return currentPrompt
  const trimmed = currentPrompt.trim()
  if (!trimmed) return cleanSnippet + '.'
  if (trimmed.toLowerCase().includes(cleanSnippet.toLowerCase())) return currentPrompt
  const sep = /[.!?。！？]$/.test(trimmed) ? ' ' : ', '
  return `${trimmed}${sep}${cleanSnippet}.`
}
