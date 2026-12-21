# quiz_bank.py — the quiz bank for start_exam_session.
#
# STAGING ONLY. Pure data (no code borrowed from anywhere).
#
# Provenance: these 8 MCQs + 2 essay prompts are transcribed from the
# exam-mode staging fixture in
# /srv/selena-data/tmp/exam-mode-20261117/proof/run_proof.py
# (the Lipid proof bank, authored for the staged exam-mode build). They
# are the ONLY quiz bank that exists in the staged trees. No Shiori code,
# no external question source, no invented questions: a deck with no
# staged bank gets an honest "no bank yet" error instead of made-up
# questions.
#
# The rubric keywords are the grading key: they are used server-side by
# the staged exam_session grader and are NEVER sent to the client
# (start_exam_session returns prompt + total_points only).

# Deck-name substrings that select the Lipid bank.
LIPID_DECK_MATCHES = ("lipid", "الدهون", "lipids")

LIPID_MCQ_BANK = [
    {
        "id": "m1",
        "topic": "تصنيف الدهون",
        "question": "أي مما يلي حمض دهني أساسي؟",
        "options": ("حمض البالمتيك", "حمض اللينوليك",
                    "حمض الستياريك", "حمض الأوليك"),
        "correct_index": 1,
    },
    {
        "id": "m2",
        "topic": "تصنيف الدهون",
        "question": "رقم اليود يقيس:",
        "options": ("التشبع", "درجة عدم التشبع",
                    "الوزن الجزيئي", "نقطة الانصهار"),
        "correct_index": 1,
    },
    {
        "id": "m3",
        "topic": "هضم وامتصاص الدهون",
        "question": "دور أملاح الصفراء الأساسي:",
        "options": ("هضم البروتين", "استحلاب الدهون",
                    "امتصاص الجلوكوز", "تكسير النشا"),
        "correct_index": 1,
    },
    {
        "id": "m4",
        "topic": "هضم وامتصاص الدهون",
        "question": "الكوليسترول يُمتص عبر:",
        "options": ("الكيلوميكرونات", "الدم البابي مباشرة",
                    "اللمف فقط", "الكلى"),
        "correct_index": 0,
    },
    {
        "id": "m5",
        "topic": "أكسدة الأحماض الدهنية",
        "question": "بيتا-أكسدة تحدث في:",
        "options": ("السيتوسول", "مصفوفة الميتوكوندريا",
                    "النواة", "الشبكة الإندوبلازمية"),
        "correct_index": 1,
    },
    {
        "id": "m6",
        "topic": "أكسدة الأحماض الدهنية",
        "question": "ناقل الأحماض الدهنية طويلة السلسلة:",
        "options": ("الألبومين", "الكارنيتين",
                    "الإنسولين", "الليباز"),
        "correct_index": 1,
    },
    {
        "id": "m7",
        "topic": "الكوليسترول",
        "question": "الستاتين يعمل على:",
        "options": ("HMG-CoA reductase", "الليباز",
                    "الأميلاز", "الببسين"),
        "correct_index": 0,
    },
    {
        "id": "m8",
        "topic": "الكوليسترول",
        "question": "HDL يقوم بـ:",
        "options": ("نقل الكوليسترول للأنسجة",
                    "إعادة الكوليسترول للكبد",
                    "تصنيع الصفراء", "هضم الدهون"),
        "correct_index": 1,
    },
]

LIPID_ESSAY_PROMPTS = [
    {
        "id": "e1",
        "topic": "هضم وامتصاص الدهون",
        "prompt": "اشرح خطوات هضم وامتصاص الدهون من الفم حتى الدم.",
        "rubric": [
            {"id": "c1", "description": "استحلاب بأملاح الصفراء",
             "keywords": ("املاح الصفراء|الصفراء",), "points": 2},
            {"id": "c2",
             "description": "ليباز بنكرياسي في الأمعاء الدقيقة",
             "keywords": ("ليباز|الامعاء الدقيقه",), "points": 2},
            {"id": "c3", "description": "كيلوميكرونات لنقل الدهون",
             "keywords": ("كيلوميكرون",), "points": 2},
            {"id": "c4",
             "description": "أحماض قصيرة السلسلة للدم البابي",
             "keywords": ("الدم البابي|قصيره السلسله",), "points": 2},
        ],
    },
    {
        "id": "e2",
        "topic": "أكسدة الأحماض الدهنية",
        "prompt": "اشرح بيتا-أكسدة ونواتجها ودور الكارنيتين.",
        "rubric": [
            {"id": "c1", "description": "تكسير إلى أسيتيل-CoA",
             "keywords": ("اسيتيل",), "points": 2},
            {"id": "c2", "description": "تحدث في الميتوكوندريا",
             "keywords": ("ميتوكوندريا",), "points": 2},
            {"id": "c3", "description": "الكارنيتين ناقل",
             "keywords": ("كارنيتين",), "points": 2},
            {"id": "c4", "description": "إنتاج طاقة ATP",
             "keywords": ("طاقه|ATP",), "points": 2},
        ],
    },
]
