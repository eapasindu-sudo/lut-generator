# CopyCat for DaVinci Resolve Studio

Reference image ekak (screenshot ekak unath kamak na) dammama, eke grade eka Resolve eke **edit karanna puluwan node tree ekak** widihata hadanawa.

**Requirements:** DaVinci Resolve **Studio** 20 (Windows). Free version eke Workflow Integrations na.

## Install
1. [Releases](https://github.com/eapasindu-sudo/lut-generator/releases) walin `CopyCat-Resolve-Setup-x.y.z.exe` download karala run karanna (admin permission ahanawa).
2. Resolve restart karanna → **Workspace → Workflow Integrations → CopyCat**.

Aluth version ekak awama panel eke uda "Update" button ekak penawa — click karama installer eka download wela open wenawa.

**Windows Defender / SmartScreen:** installer eka code-signed na. "Windows protected your PC" awoth **More info → Run anyway**. Defender eka file eka quarantine kaloth: Windows Security → Virus & threat protection → Protection history → **Allow on device**, saha file eka https://www.microsoft.com/en-us/wdsi/filesubmission ekata false positive widihata submit karanna.

## Use
1. Color page eke playhead eka clip eka uda thiyanna.
2. **Choose reference** → reference photo(s) thoranna.
3. Input colour space eka thoranna (S-Log3 / Cineon / already Rec.709) saha exposure compensation.
4. **Create Grade**. CopyCat eka:
   - clip ekata aluth **local version** ekak ("CopyCat N") hadanawa — oyage original grade eka wenas wenne na;
   - frame eka analyse karala node tree eka apply karanawa;
   - Resolve render karapu frame eka target ekka compare karala passes 3k values hadanawa.
5. "Show node tree building live" on nam, Resolve node editor eke nodes ekin eka hadena hati penawa, refine passes walin values live wenas wenawa.
6. **Restore original** → kalin version ekata yanawa.

## My PowerGrade mode
Oyage PowerGrade eka thiyagenama reference tone ekata galapanna:
1. Gallery eke PowerGrade still eka right click → **Export** → `.drx` file eka.
2. Panel eke **My PowerGrade** → **Choose .drx** → **Match node** (default: TRIM wage his node eka).
3. **Exposure / WB**, **Contrast**, **Saturation** walata oyage nodes thoranna (default: EXP, EXP, SAT).
4. **Create Grade** — CopyCat eka oyage PowerGrade eke e nodes wala Offset R/G/B, Contrast, Saturation values Resolve eke render karamin optimise karanawa (Gauss-Newton), ita passe TRIM node eke fine CDL ekak danawa. Anith hama dewalakma (CST, LUTs, Glow, Grain, mixers, curves) byte-for-byte ehemamai.
5. **Brightness match** eken reference eke brightness eka kochchara ganna oone da kiyala hadanna (default 30%, oyage exposure eka thiyagannawa).

## Node tree
`INPUT (input LUT) → EXPOSURE → BALANCE → CONTRAST (Y curve) → COLOR (R/G/B curves) → SAT (saturation + Lum vs Sat) → HUE (Hue vs Sat, experimental) → SKIN → LOOK`

EXPOSURE, BALANCE, SKIN, LOOK nodes his — oyata tweak karanna.

## Notes
- Hue-wise saturation (Hue vs Sat curve) eka **experimental**. Resolve eka hue curves hariyatama format karala nathnam crash wenna puluwan nisa, verify karapu band layout eka witharai use karanne. Mul paara test project ekaka try karanna.
- DRX encoding eka [davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp) (MIT) eke codec eken — `vendor/LICENSE-davinci-resolve-mcp.txt`.
