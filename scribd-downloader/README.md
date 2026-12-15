# Scribd Downloader — مشروع Cloudflare كامل

موقع ويب (واجهة إنجليزية) يعمل على **Cloudflare Pages + Pages Functions (Workers) + D1 (بدون R2)**، مع لوحة إدارة ونظام إعلانات وSEO واختبارات.

## ما يفعله هذا المشروع وما لا يفعله (اقرأ هذا أولاً)

| نوع الرابط | ما يحدث فعلاً |
|---|---|
| **رابط PDF مباشر** (متاح للعامة بلا تسجيل دخول) | يجلبه الخادم، يتحقق أنه PDF حقيقي وضمن الحد الأقصى للحجم، لا يخزن نسخة على الخادم؛ بعد التحقق يعيد توجيه المستخدم إلى رابط PDF العام الأصلي. |
| **رابط مستند Scribd** | يرسل الرابط إلى خدمة Python منفصلة تستخدم Playwright لالتقاط الصفحات التي يعرضها Scribd بالفعل في المعاينة العامة، ثم تجمعها في PDF وتحتفظ به خدمة المعالجة الخارجية مؤقتاً في الذاكرة، ثم تمرر التنزيل عبر Pages. إذا لم تكن صفحات المعاينة متاحة، تفشل المهمة برسالة واضحة. |

**محرك Scribd منفصل عن Cloudflare:** يستخدم Playwright لعرض صفحة المعاينة المضمنة والتقاط الصفحات المرئية للعامة فقط. لا يسجل الدخول، ولا يستخدم ملفات تعريف الارتباط أو بيانات حساب، ولا يفتح المستندات المدفوعة أو يتجاوز الاشتراك أو أي حماية تقنية. إذا لم يعرض Scribd صفحات المعاينة، فلن ينتج الموقع PDF. استخدم الخدمة فقط للمستندات التي تملك حق حفظها. روابط `scribd.com` و`scribdassets.com` تظل محظورة في مسار جلب PDF المباشر.

### ما اختُبر فعلاً وما لم يُختبر

شغّلت بعد الدمج: 15 اختبار وحدة JavaScript، وفحص ترجمة Python (`py_compile`) وفحص صياغة ملفات JavaScript. لم أتمكن من تشغيل Docker أو اختبار خدمة Playwright مع Scribd فعلياً في هذه البيئة.

**لم يُختبر**، لأن بيئة التطوير لا تملك حساب Cloudflare أو خدمة Docker منشورة ولا يمكنها الوصول إلى مستندات Scribd الحقيقية:
1. النشر الفعلي على حساب Cloudflare الخاص بك.
2. عرض صفحات Scribd الفعلية وإنشاء PDF عبر خدمة Playwright المنشورة.
3. عرض الواجهة في متصفح حقيقي أو على الهاتف (الصفحات تُخدم بنجاح، لكن لم تُفحص بصرياً).
4. محرك Python/Playwright على خدمة استضافة خارجية مع مستند Scribd متاح للمعاينة.
5. أكواد الإعلانات الحقيقية من Adsterra وMonetag وInfolinks.
6. حدود الخطة المجانية الحالية (أرقام Cloudflare تتغير؛ راجع صفحات الأسعار). خصوصاً حد زمن المعالج 10ms للطلب في الخطة المجانية: معظم العمل هنا إدخال/إخراج، لكن إن ظهرت أخطاء "Exceeded CPU" مع ملفات كبيرة فخفّض الحد الأقصى للحجم من لوحة الإدارة أو انتقل للخطة المدفوعة.

## المتطلبات

- حساب Cloudflare مع قاعدة D1 مجانية ضمن حدودها. لا يستخدم هذا الإصدار R2 ولا يحتاج إلى تفعيل فوترة R2.
- خدمة Docker خارجية لتشغيل Python + Chromium (مثل VPS أو خدمة حاويات)، إضافة إلى Node.js 20 أو أحدث للنشر.

## النشر خطوة بخطوة

```bash
# 1) ثبّت الأدوات (داخل مجلد المشروع)
npm install

# 2) سجّل الدخول إلى Cloudflare (يفتح المتصفح)
npx wrangler login

# 3) أنشئ قاعدة البيانات D1 — انسخ database_id الذي يظهر في الناتج
npx wrangler d1 create scribd-downloader-db
```

4. افتح `wrangler.toml` و`workers/cleanup/wrangler.toml` واستبدل `REPLACE_WITH_YOUR_D1_DATABASE_ID` بالقيمة التي نسختها (في الملفين).

```bash
# 5) أنشئ جداول القاعدة
npm run migrate:remote

# 7) أنشئ مشروع Pages
npx wrangler pages project create scribd-downloader --production-branch main

# 8) ولّد سراً عشوائياً قوياً لـ SESSION_SECRET وانسخه
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 9) أضف السرّين (سيطلب منك لصق القيمة)
npx wrangler pages secret put SESSION_SECRET --project-name scribd-downloader
npx wrangler pages secret put ADMIN_PASSWORD --project-name scribd-downloader   # 12 حرفاً على الأقل، يفضّل جملة طويلة

# 10) انشر الموقع
npm run deploy

# 11) انشر عامل التنظيف المجدول (كل 15 دقيقة)
npm run deploy:cleanup
```

بعد الخطوة 10 يظهر لك عنوان مثل `https://scribd-downloader.pages.dev`.

12. **اضبط النطاق في ملفات SEO** (canonical وsitemap وrobots) ثم أعد النشر:
```bash
npm run set-domain -- https://scribd-downloader.pages.dev     # أو نطاقك الخاص
npm run deploy
```
14. (اختياري) نطاق خاص: Pages ← مشروعك ← Custom domains.
15. ادخل إلى `/admin/` بكلمة المرور التي وضعتها. راجع `docs/ADMIN-AND-ADS.md`.

> بعد أي تعديل على الأسرار أو المتغيرات أعد النشر (`npm run deploy`).


### ملاحظات مهمة في إصدار No-R2

- لا تُحفظ ملفات PDF في Cloudflare؛ روابط PDF المباشرة تُحوّل المستخدم إلى المصدر الأصلي بعد التحقق، لذلك يعتمد توفر الملف على المصدر.
- ملفات Scribd المسموح بمعاينتها علنًا تُحفظ مؤقتًا في ذاكرة خدمة `scribd-renderer` ثم تُمرر للمستخدم. إعادة تشغيل خدمة المعالجة تمحو النتائج الجارية والمكتملة من ذاكرتها.
- هذا التعديل يلغي R2 فقط؛ ما زالت قاعدة D1 مطلوبة للوظائف ولوحة الإدارة ومعلومات المهام.
- خدمة `scribd-renderer` تحتاج استضافة Python/Playwright منفصلة. لا يمكن ضمان استضافة دائمة مجانية لها؛ الخطط المجانية قد تنام أو تفرض حدودًا.

### إعداد محرك Scribd (مطلوب لروابط Scribd)

الموقع يستخدم خدمة مستقلة لأن Cloudflare Workers لا تشغّل Chromium/Playwright. انشر المجلد `scribd-renderer/` كخدمة Docker على Render أو Railway أو VPS. راجع `scribd-renderer/README.md` للتفاصيل. بعد النشر، أضف عنوان الخدمة ورمزها السري إلى Cloudflare Pages:

```bash
npx wrangler pages secret put SCRIBD_RENDERER_URL --project-name scribd-downloader
npx wrangler pages secret put SCRIBD_RENDERER_TOKEN --project-name scribd-downloader
```

ضع عنوان HTTPS العام للخدمة في السر الأول، والرمز نفسه الذي عيّنته في متغير `RENDERER_TOKEN` داخل خدمة Docker في السر الثاني. ثم أعد نشر Pages. لا تضع الرمز في ملفات JavaScript أو `wrangler.toml`.

**مهم:** خدمة Python تحتفظ بحالة المهام وملفات PDF في الذاكرة، لذا استخدم نسخة واحدة (replica) ولا تعِد تشغيلها أثناء المعالجة. المهام القديمة تُزال تلقائياً بعد نحو ساعتين. قد لا تعرض بعض مستندات Scribd أي صفحات عامة؛ في هذه الحالة لن يعمل التحويل.

## التشغيل والاختبار محلياً

```bash
cp .dev.vars.example .dev.vars        # ثم عدّل كلمة المرور والسر
npm run migrate:local
npm test                              # اختبارات الوحدة
npm run dev                           # الموقع على http://localhost:8788
# في طرفية ثانية (يتطلب ALLOW_PRIVATE_FETCH=true في .dev.vars — للاختبار المحلي فقط!):
ADMIN_PASSWORD=كلمة_المرور_نفسها npm run smoke
```

**تحذير:** `ALLOW_PRIVATE_FETCH=true` يعطّل حماية SSRF. لا تضعه أبداً في الإنتاج.

## هيكل المشروع

```
public/                الموقع الثابت (HTML/CSS/JS) + robots/sitemap/_headers
public/admin/          لوحة الإدارة
functions/api/         نقطة دخول Pages Functions (/api/*)
src/                   منطق الخادم: router, jobs, admin, auth, db, validate, cleanup
workers/cleanup/       عامل مجدول يحذف الملفات المنتهية
migrations/            مخطط قاعدة D1
scripts/               set-domain.mjs, smoke.mjs
tests/                 اختبارات الوحدة
docs/                  دليل القاعدة/التخزين/الأسرار + دليل الإدارة والإعلانات
```

## إضافة الفرنسية والعربية لاحقاً

- نصوص JavaScript في `public/js/i18n.js`: انسخ كائن `en` تحت مفتاح `fr` أو `ar`.
- انسخ صفحات HTML إلى `public/fr/` و`public/ar/`، غيّر `<html lang="fr">` (و`dir="rtl"` للعربية) وأضف وسوم `hreflang` (موضع التعليق موجود في `<head>`).
- ملف CSS يستخدم خصائص منطقية (`inline-start`…) لدعم RTL دون تغيير.

## استكشاف الأخطاء

| العرَض | السبب والحل |
|---|---|
| `Server storage is not configured` | ربط D1 غير موجود: تأكد من `wrangler.toml` ثم أعد النشر. |
| `Server secrets are not configured` | لم تضف `SESSION_SECRET` (32 حرفاً على الأقل). |
| `Admin is not configured` | لم تضف `ADMIN_PASSWORD` (12 حرفاً على الأقل). |
| فشل `d1 migrations apply` | تأكد من `database_id` الصحيح وأنك سجلت الدخول. |
| الملفات لا تُحذف | تأكد من نشر `workers/cleanup` (الخطوة 11). |
