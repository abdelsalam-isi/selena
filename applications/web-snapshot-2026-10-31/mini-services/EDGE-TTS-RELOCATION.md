# Edge-TTS — نقل بيئة Python خارج جذر Next.js (2026-10-31)

## ما كان عليه الوضع
- كانت بيئة Python هنا: `mini-services/edge-tts-engine/venv/`
  (1286 ملفًا، 27MB، حزمة `edge-tts 7.3.1` + تبعياتها).
- لا يوجد أي مرجع لها في كود Selena: بحث كامل في `src/` و`server.js`
  و`package.json` و`next.config.ts` عن `edge-tts` / `edge_tts` / `venv` /
  `mini-services` أعاد صفر نتيجة (كلمة `edge` في `tts.ts` تعني مزود
  Hermes الخارجي، وليست هذه البيئة).

## لماذا كسرت البناء
- Turbopack يمسح شجرة جذر المشروع، وسجل البناء الأول يثبت السبب
  حرفيًا: `Symlink mini-services/edge-tts-engine/venv/bin/python3.13
  is invalid, it points out of the filesystem root`.
- الروابط هي بنية الـvenv نفسها ولا يمكن إصلاحها دون كسرها:
  `bin/python3.13 -> python3 -> /usr/bin/python3` (خارج الجذر)،
  و`lib64 -> lib`. لا توجد سلسلة استيراد من كود Next إليها؛
  المشكلة هي وجودها داخل الجذر فقط.

## الموقع الجديد (الفصل المعماري)
- محليًا: `../selena-services/edge-tts-engine/venv/`
  (شقيق لمجلد `selena-web`، خارج جذر Next تمامًا).
- على الإنتاج (عند النشر): ` /opt/selena-services/edge-tts-engine/venv/`
  شقيقًا لـ `/opt/selena-web/`، لا داخله.
- لم يُحذف أي ملف: النقل حفظ العدد والحجم كما هما
  (1286 ملفًا، 27MB)، وحزمة `edge_tts` سليمة في الموقع الجديد.

## التشغيل من الموقع الجديد (على مضيف الإنتاج)
- البيئة بُنيت على مضيف الإنتاج نفسه (`pyvenv.cfg`: python 3.13.15،
  والأمر الأصلي `/usr/bin/python3 -m venv
  /opt/selena-web/mini-services/edge-tts-engine/venv`)، لذلك على ذلك
  المضيف يعمل الأمر بعد تحديث المسار فقط:
  `/opt/selena-services/edge-tts-engine/venv/bin/edge-tts ...`
- لا يوجد مسار تشغيل موثق داخل كود Selena يُحدَّث، لأن الكود لا
  يستدعيها أصلًا؛ أي سكربت خارجي كان يستدعي المسار القديم يجب أن
  يستدعي المسار الجديد.

## قيد صريح في بيئة Muse الحالية (ليس نتيجة النقل)
- في هذه البيئة الافتراضية البيئة غير قابلة للتشغيل أصلًا، قبل النقل
  وبعده بالتساوي: بايثون النظام هنا 3.12 بينما حزم البيئة تحت
  `lib/python3.13`، وملف `edge-tts` التنفيذي يحمل shebang مطلقًا
  لمسار الإنتاج `/opt/selena-web/...` غير الموجود هنا، فيفشل
  بـ `No module named edge_tts` / `required file not found`.
  هذا قصور قابلية نقل مسبق، وليس أثرًا للنقل، ولا يُدَّعى هنا أن
  الخدمة اختُبرت تشغيليًا في هذه البيئة — اختبار التشغيل الحقيقي
  يجب أن يتم على مضيف الإنتاج حيث بُنيت البيئة.
