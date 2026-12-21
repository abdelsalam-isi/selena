// ═══════════════════════════════════════════════════════════════════
// بنك التمارين (أمر المالك نقاط 58-64) — ٤٨ تمرين حقيقي عربي/إنجليزي:
// اسم + مجموعة عضلية + معدات + مستوى صعوبة + وصف قصير. بيتزرع seed
// في الداتابيز (WorkoutBankExercise) مرة واحدة بشكل idempotent أول
// ما الـAPI/الصفحة تفتح — عشان البحث يبقى على بيانات حقيقية.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";

export interface BankSeedItem {
  name: string;
  nameEn: string;
  muscle: string;
  muscleEn: string;
  equipment: string;
  equipmentEn: string;
  level: string;
  description: string;
}

// ─── ٤٨ تمرين حقيقي (٨ مجموعات عضلية) ─────────────────────────────
export const WORKOUT_BANK_SEED: BankSeedItem[] = [
  // ═══ صدر ═══
  { name: "بنش برس بالبار", nameEn: "Barbell Bench Press", muscle: "صدر", muscleEn: "Chest", equipment: "بار + مقعد", equipmentEn: "Barbell + Bench", level: "متوسط", description: "التمرين الأساسي لتضخيم الصدر — نزول البار لحد الصدر ودفعه لأعلى." },
  { name: "بنش برس مايل بالبار", nameEn: "Incline Barbell Press", muscle: "صدر", muscleEn: "Chest", equipment: "بار + مقعد مايل", equipmentEn: "Barbell + Incline Bench", level: "متقدم", description: "بيركز على أعلى الصدر — المقعد بزاوية ٣٠-٤٥ درجة." },
  { name: "بنش برس مايل بالدمبل", nameEn: "Incline Dumbbell Press", muscle: "صدر", muscleEn: "Chest", equipment: "دمبل + مقعد مايل", equipmentEn: "Dumbbell + Incline Bench", level: "متوسط", description: "مدى حركة أوسع للدمبلين مع تركيز على أعلى الصدر." },
  { name: "تفتيح بالدمبل على مقعد", nameEn: "Dumbbell Fly", muscle: "صدر", muscleEn: "Chest", equipment: "دمبل + مقعد", equipmentEn: "Dumbbell + Bench", level: "متوسط", description: "فتح الذراعين جانبًا بحركة قوسية لعزل عضلات الصدر." },
  { name: "بيك ديك (جهاز الصدر)", nameEn: "Pec Deck Machine", muscle: "صدر", muscleEn: "Chest", equipment: "جهاز", equipmentEn: "Machine", level: "مبتدئ", description: "سحب الكوعين لبعض عزل الصدر — آمن وسهل للمبتدئين." },
  { name: "كروس أوفر بالكابل", nameEn: "Cable Crossover", muscle: "صدر", muscleEn: "Chest", equipment: "كابل", equipmentEn: "Cable", level: "متقدم", description: "تقاطع الكابلين قدام الجسم لعضلة صدر مشدودة آخر الحركة." },
  { name: "ضغط (بش أبس)", nameEn: "Push-Ups", muscle: "صدر", muscleEn: "Chest", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "مبتدئ", description: "أساسي في أي مكان — الصدر والترايسبس والأكتاف والبطن." },

  // ═══ ظهر ═══
  { name: "عقفة (بارفكس)", nameEn: "Pull-Ups", muscle: "ظهر", muscleEn: "Back", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "متقدم", description: "الشد لأعلى بالذراعين — أفضل تمرين لعرض الظهر." },
  { name: "سحب عالي (لات بول داون)", nameEn: "Lat Pulldown", muscle: "ظهر", muscleEn: "Back", equipment: "كابل", equipmentEn: "Cable", level: "مبتدئ", description: "بديل العقفة بالوزن المطلوب — بناء عضلة الظهر العريضة." },
  { name: "تجديف بالبار", nameEn: "Barbell Row", muscle: "ظهر", muscleEn: "Back", equipment: "بار", equipmentEn: "Barbell", level: "متوسط", description: "انحناء وسحب البار للبطن — سمك الظهر الأوسط." },
  { name: "تجديف بالدمبل بذراع واحدة", nameEn: "One-Arm Dumbbell Row", muscle: "ظهر", muscleEn: "Back", equipment: "دمبل + مقعد", equipmentEn: "Dumbbell + Bench", level: "مبتدئ", description: "تجديف بذراع واحدة مع دعم الأخرى — عزل ومدى كامل." },
  { name: "تجديف بالكابل جالس", nameEn: "Seated Cable Row", muscle: "ظهر", muscleEn: "Back", equipment: "كابل", equipmentEn: "Cable", level: "مبتدئ", description: "سحب الكابل للبطن والظهر مفتوح — قوة وسماكة الظهر." },
  { name: "سحب مستقيم بالكابل", nameEn: "Straight-Arm Pulldown", muscle: "ظهر", muscleEn: "Back", equipment: "كابل", equipmentEn: "Cable", level: "متوسط", description: "ذراعين مفرودين وسحب الكابل للفخذ — عزل عضلة اللاتس." },
  { name: "رفعة ميتة (ديدلفت)", nameEn: "Deadlift", muscle: "ظهر", muscleEn: "Back", equipment: "بار", equipmentEn: "Barbell", level: "متقدم", description: "ملك تمارين القوة — الظهر كله والرجلين والقبضة." },

  // ═══ أكتاف ═══
  { name: "ضغط أكتاف بالبار (عسكري)", nameEn: "Overhead Press", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "بار", equipmentEn: "Barbell", level: "متوسط", description: "دفع البار من أعلى الصدر ل فوق الرأس — قوة الكتف الأمامي." },
  { name: "ضغط أكتاف بالدمبل", nameEn: "Dumbbell Shoulder Press", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "ضغط الدمبلين جالس أو واقف — مدى حركة أوسع بالأمان." },
  { name: "رفرفة جانبية بالدمبل", nameEn: "Lateral Raise", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "رفع الدمبلين جانبًا لمستوى الكتف — عرض الأكتاف." },
  { name: "رفرفة أمامية بالطبق", nameEn: "Front Plate Raise", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "طبق وزن", equipmentEn: "Weight Plate", level: "مبتدئ", description: "رفع الطبق من قدام ل مستوى العينين — الكتف الأمامي." },
  { name: "تجديف عمودي بالبار", nameEn: "Upright Row", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "بار", equipmentEn: "Barbell", level: "متقدم", description: "سحب البار عموديًا للذقن — الكتف الجانبي والترابيس." },
  { name: "ضغط أرنولد", nameEn: "Arnold Press", muscle: "أكتاف", muscleEn: "Shoulders", equipment: "دمبل", equipmentEn: "Dumbbell", level: "متقدم", description: "ضغط مع لف الرسغ — تفعيل رؤوس الكتف الثلاثة." },

  // ═══ بايسبس ═══
  { name: "مرجحة بالبار", nameEn: "Barbell Curl", muscle: "بايسبس", muscleEn: "Biceps", equipment: "بار", equipmentEn: "Barbell", level: "مبتدئ", description: "ثني الذراعين بالبار — أساسي لتضخيم البايسبس." },
  { name: "مرجحة بالدمبل بالتبادل", nameEn: "Alternating Dumbbell Curl", muscle: "بايسبس", muscleEn: "Biceps", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "مرجحة بذراع واحدة بالتبادل مع لف الرسغ." },
  { name: "مرجحة مطرقة", nameEn: "Hammer Curl", muscle: "بايسبس", muscleEn: "Biceps", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "قبضة مطرقة محايدة — البايسبس والعضلة العضدية." },
  { name: "مرجحة على مقعد مايل", nameEn: "Incline Dumbbell Curl", muscle: "بايسبس", muscleEn: "Biceps", equipment: "دمبل + مقعد مايل", equipmentEn: "Dumbbell + Incline Bench", level: "متوسط", description: "استلقاء مايل ومرجحة لأسفل — شد كامل للبايسبس." },
  { name: "مرجحة بالكابل", nameEn: "Cable Curl", muscle: "بايسبس", muscleEn: "Biceps", equipment: "كابل", equipmentEn: "Cable", level: "مبتدئ", description: "مقاومة ثابتة طول الحركة — بداية من فوق." },

  // ═══ ترايسبس ═══
  { name: "ديبس على المتوازي", nameEn: "Triceps Dips", muscle: "ترايسبس", muscleEn: "Triceps", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "متوسط", description: "نزول ورفع الجسم على المتوازي — ترايسبس وصدر سفلي." },
  { name: "ضغط فرنسي بالبار", nameEn: "Skull Crushers", muscle: "ترايسبس", muscleEn: "Triceps", equipment: "بار + مقعد", equipmentEn: "Barbell + Bench", level: "متوسط", description: "ثني البار للجبهة والذراع ثابتة — عزل الترايسبس." },
  { name: "باش داون بالكابل", nameEn: "Cable Pushdown", muscle: "ترايسبس", muscleEn: "Triceps", equipment: "كابل", equipmentEn: "Cable", level: "مبتدئ", description: "دفع الكابل لأسفل مع تثبيت الكوع — أسهل عزل للترايسبس." },
  { name: "كيك باك بالدمبل", nameEn: "Dumbbell Kickback", muscle: "ترايسبس", muscleEn: "Triceps", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "مد الذراع لورا بالدمبل مع انحناء الجسم." },
  { name: "ضغط ضيق بالبار", nameEn: "Close-Grip Bench Press", muscle: "ترايسبس", muscleEn: "Triceps", equipment: "بار + مقعد", equipmentEn: "Barbell + Bench", level: "متقدم", description: "بنش برس بقبضة ضيقة — ترايسبس بقوة مضاعفة." },

  // ═══ رجلين ═══
  { name: "سكوات بالبار (القرفصاء)", nameEn: "Barbell Squat", muscle: "رجلين", muscleEn: "Legs", equipment: "بار", equipmentEn: "Barbell", level: "متقدم", description: "أعظم تمرين للرجلين كاملة — الوِتر والركبة والجزء السفلي." },
  { name: "سكوات بوزن الجسم", nameEn: "Bodyweight Squat", muscle: "رجلين", muscleEn: "Legs", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "مبتدئ", description: "قرفصاء بدون أوزان — إتقان الحركة قبل البار." },
  { name: "دفع الرجل في الجهاز", nameEn: "Leg Press", muscle: "رجلين", muscleEn: "Legs", equipment: "جهاز", equipmentEn: "Machine", level: "مبتدئ", description: "دفع الوزن بالرجلين جالسًا — حمل ثقيل بأمان على الظهر." },
  { name: "لنج بالدمبل", nameEn: "Dumbbell Lunge", muscle: "رجلين", muscleEn: "Legs", equipment: "دمبل", equipmentEn: "Dumbbell", level: "متوسط", description: "خطوة واسعة للأمام ونزول — توازن ورباعية الفخذ." },
  { name: "رومانيان ديدلفت", nameEn: "Romanian Deadlift", muscle: "رجلين", muscleEn: "Legs", equipment: "بار", equipmentEn: "Barbell", level: "متقدم", description: "انحناء بالبار والرجل شبه مفرودة — أوتار الركبة." },
  { name: "سحب الرجل راقدًا", nameEn: "Leg Curl", muscle: "رجلين", muscleEn: "Legs", equipment: "جهاز", equipmentEn: "Machine", level: "مبتدئ", description: "ثني الرجل في الجهاز راقدًا — عزل أوتار الركبة." },
  { name: "مد الرجل في الجهاز", nameEn: "Leg Extension", muscle: "رجلين", muscleEn: "Legs", equipment: "جهاز", equipmentEn: "Machine", level: "مبتدئ", description: "فرد الرجل لأعلى جالسًا — عزل الرباعية." },
  { name: "رفع السمانة واقفًا", nameEn: "Standing Calf Raise", muscle: "رجلين", muscleEn: "Legs", equipment: "جهاز", equipmentEn: "Machine", level: "مبتدئ", description: "الصعود على أطراف الأصابع — تضخيم السمانة." },
  { name: "هيب ثرست", nameEn: "Hip Thrust", muscle: "رجلين", muscleEn: "Legs", equipment: "بار + مقعد", equipmentEn: "Barbell + Bench", level: "متوسط", description: "دفع الورك لأعلى والكتف على المقعد — الألوية." },

  // ═══ بطن ═══
  { name: "بلانك", nameEn: "Plank", muscle: "بطن", muscleEn: "Core", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "مبتدئ", description: "ثبات الجسم مستقيمًا على الساعدين — ثبات العمود الفقري." },
  { name: "كرانش", nameEn: "Crunches", muscle: "بطن", muscleEn: "Core", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "مبتدئ", description: "رفع الكتفين عن الأرض — عضلات البطن الأمامية." },
  { name: "رفع الرجلين معلقًا", nameEn: "Hanging Leg Raise", muscle: "بطن", muscleEn: "Core", equipment: "عقافة", equipmentEn: "Pull-Up Bar", level: "متقدم", description: "رفع الرجلين معلقًا على العقافة — البطن السفلية." },
  { name: "رشة روسية بالدمبل", nameEn: "Russian Twist", muscle: "بطن", muscleEn: "Core", equipment: "دمبل", equipmentEn: "Dumbbell", level: "مبتدئ", description: "لف الجذع يمين وشمال بالدمبل — القطرية." },
  { name: "عجلة البطن", nameEn: "Ab Wheel Rollout", muscle: "بطن", muscleEn: "Core", equipment: "عجلة", equipmentEn: "Ab Wheel", level: "متقدم", description: "فرد الجسم بالعجلة قدام ورد — أقوى تمرين بطن." },

  // ═══ كارديو ═══
  { name: "جري على السير", nameEn: "Treadmill Run", muscle: "كارديو", muscleEn: "Cardio", equipment: "جهاز كارديو", equipmentEn: "Cardio Machine", level: "مبتدئ", description: "جري ثابت أو متدرج — حرق السعرات ولياقة القلب." },
  { name: "نط الحبل", nameEn: "Jump Rope", muscle: "كارديو", muscleEn: "Cardio", equipment: "حبل", equipmentEn: "Rope", level: "مبتدئ", description: "نط سريع بالحبل — كارديو + رشاقة + سمانة." },
  { name: "بربي", nameEn: "Burpees", muscle: "كارديو", muscleEn: "Cardio", equipment: "وزن الجسم", equipmentEn: "Bodyweight", level: "متقدم", description: "قرفصاء ودفع وضغط وقفزة — إرهاق كامل للجسم." },
  { name: "دراجة ثابتة HIIT", nameEn: "Stationary Bike HIIT", muscle: "كارديو", muscleEn: "Cardio", equipment: "جهاز كارديو", equipmentEn: "Cardio Machine", level: "مبتدئ", description: "تبديل سرعات عالية/منخفضة — حرق مكثف بوقت قصير." },
];

/** التسمية العربية لمستوى الصعوبة (للعرض) */
export const LEVEL_AR: Record<string, string> = {
  "مبتدئ": "مبتدئ",
  "متوسط": "متوسط",
  "متقدم": "متقدم",
};

/**
 * زرع البنك في الداتابيز (idempotent) — بيتم مرة واحدة فقط: لو عدد
 * الصفوف ≥ عدد عناصر الـseed مش بنزرع تاني. بيرجع عدد التمارين الحالي.
 */
export async function ensureWorkoutBank(): Promise<number> {
  const existing = await db.workoutBankExercise.count();
  if (existing >= WORKOUT_BANK_SEED.length) return existing;
  // بذر إضافي فقط لو فيه قصور (ما بيحصلش في الاستخدام الطبيعي)
  if (existing > 0 && existing < WORKOUT_BANK_SEED.length) {
    // البنك مزروع جزئيًا (نادر) — نكمل الباقي بأمان
    await db.workoutBankExercise.createMany({
      data: WORKOUT_BANK_SEED.slice(existing).map((e, i) => ({
        ...e,
        ord: existing + i,
      })),
    });
    return existing + (WORKOUT_BANK_SEED.length - existing);
  }
  await db.workoutBankExercise.createMany({
    data: WORKOUT_BANK_SEED.map((e, i) => ({ ...e, ord: i })),
  });
  return WORKOUT_BANK_SEED.length;
}
