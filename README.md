# FalconSight

برنامج لكتابة تقارير فحوصات العين (FFA وOCT وWF-OCTA وPentacam ومجال الإبصار وغيرها).

**للاستخدام:** افتح صفحة البرنامج على GitHub Pages، أو نزّل ملف `index.html` وافتحه في المتصفح. مش محتاج تثبيت.

## قبل ما تستخدمه مع مرضى

- التقارير بتتحفظ في المتصفح ده بس، على الجهاز ده بس، ومن غير تشفير. أي حد يقدر يفتح حساب الكمبيوتر يقدر يشوفها. اعمل نسخة احتياطية من **Settings** (ملف النسخة مشفر بكلمة سر).
- القوالب الـ131 لسه ما راجعهاش استشاري. القايمة وفيها التناقضات المعروفة في [docs/template-review.md](docs/template-review.md). البرنامج مش بيسمح باعتماد تقرير متملي من قالب غير لما الطبيب يأكد إنه راجع القيم.
- الاعتماد على الجهاز تأكيد من الطبيب، مش توقيع إلكتروني موثق، لأن مفيش تسجيل دخول من غير السيرفر.
- الكتابة بالذكاء الاصطناعي (**Write with AI**) محتاجة مفتاح Anthropic بتاعك من platform.claude.com، وحط له حد صرف شهري. البيانات بتروح من المتصفح لـ Anthropic على طول من غير اسم المريض ولا رقم ملفه، وتقدر تشوف اللي هيتبعت بالظبط قبل ما تبعته. جربها على حالات وهمية وقارن النص بالنتايج قبل ما تعتمد عليها.
- التنبيهات بتكشف أخطاء الكتابة والتناقض، ومش أداة تشخيص.

---

## Development

Needs Node 22 or later.

```sh
npm ci
npm run dev        # local server
npm test           # unit tests
npm run build      # writes index.html and sw.js in the repository root
npm run test:e2e   # drives the built page in Chromium (needs Playwright)
npm run test:db    # access rules on a throwaway local PostgreSQL
```

`index.html` and `sw.js` in the root are **generated**. Edit `src/`, run `npm run build`, and commit both: GitHub Pages serves the root of `main`. CI fails when they are out of date.

| Path | What it holds |
|---|---|
| `src/data/studies.json` | Every examination field. The form, report, saving, AI prompt and visit comparison are generated from it. |
| `src/data/templates.json` | Clinical templates, kept word for word. After a change run `npm run review:templates`; sign-offs already in the sheet are kept. |
| `src/core/` | Report rules, validation, storage, backup, import of old reports, DICOM. No interface code. |
| `src/ai/` | Prompt without patient identity, and the check of returned text. |
| `src/ui/` | Screens. |
| `supabase/` | Server code. **Not deployed**: see [docs/server.md](docs/server.md). |

Work on a branch and open a pull request. For a release, change `version` in `package.json` and rebuild.
