import { html } from './html';
import type { Report } from './report';
import type { Settings } from './store';

const EXAM: Record<string, string> = {
  ffa: 'تصوير الشبكية بصبغة الفلوريسين', oct: 'أشعة مقطعية على الشبكية (OCT)', cfp: 'تصوير ملون لقاع العين', fundus: 'فحص قاع العين',
  optos: 'تصوير واسع لقاع العين', wfocta: 'تصوير أوعية الشبكية بدون صبغة', pentacam: 'تصوير طبوغرافي للقرنية', vf: 'مجال الإبصار',
  octdisc: 'أشعة على العصب البصري', usbscan: 'موجات فوق صوتية على العين', ubm: 'موجات فوق صوتية على الجزء الأمامي من العين',
};
/** Matched on the start of the text so the doctor's list and the templates share one entry. */
const PLAN: [RegExp, string][] = [
  [/anti-?vegf/i, 'حقن داخل العين (مضاد لنمو الأوعية الدموية)'], [/steroid.*dexamethasone|dexamethasone implant/i, 'حقن كورتيزون داخل العين'],
  [/panretinal|pan-retinal/i, 'ليزر على أطراف الشبكية'], [/laser/i, 'ليزر موضعي على الشبكية'], [/photodynamic/i, 'علاج ضوئي ديناميكي'],
  [/vitrectomy|vitreoretinal surgery/i, 'جراحة شبكية وجسم زجاجي'], [/observation/i, 'متابعة بدون تدخل في الوقت الحالي'], [/areds/i, 'مكملات غذائية للشبكية'],
  [/topical|drops/i, 'قطرات للعين'], [/medical management/i, 'علاج دوائي'],
];
const UNIT: Record<string, [string, string, string]> = { week: ['أسبوع', 'أسبوعين', 'أسابيع'], month: ['شهر', 'شهرين', 'شهور'], year: ['سنة', 'سنتين', 'سنوات'] };

export function followUpAr(s: string): string {
  const m = s.match(/^(\d+)(?:\s*[–-]\s*(\d+))?\s*(week|month|year)s?$/i);
  if (!m) return '';
  const [one, two, many] = UNIT[m[3].toLowerCase()];
  if (m[2]) return `من ${m[1]} إلى ${m[2]} ${many}`;
  const n = Number(m[1]);
  return n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${many}` : `${n} ${one}`;
}
export const planAr = (s: string) => PLAN.find(([re]) => re.test(s))?.[1] ?? '';

/** The app never translates findings by itself: what was found is explained only in
 *  the doctor's own words. */
export function patientHtml(r: Report, st: Pick<Settings, 'clinicName' | 'clinicInfo' | 'logo'>): string {
  const plan = planAr(r.values.tttPrimary ?? ''), fu = followUpAr(r.values.tttFollowUp ?? '');
  const eye = { OD: 'العين اليمنى', OS: 'العين اليسرى', OU: 'العينان' }[r.exam.laterality];
  return html`<article class="rpt-doc patient" lang="ar" dir="rtl">
    ${r.status !== 'final' && html`<div class="rpt-draft">مسودة — لم يعتمدها الطبيب بعد</div>`}
    <header class="rpt-letterhead"><div class="rpt-logo-area">${st.logo && html`<img class="rpt-logo" src="${st.logo}" alt="">`}<div class="rpt-clinic-name">${st.clinicName}</div></div><div>${r.exam.date.split('-').reverse().join('/')}</div></header>
    <h2>ملخص الفحص للمريض</h2>
    <p><b>الاسم:</b> <span dir="auto">${r.patient.name || '—'}</span></p>
    <p><b>العين التي تم فحصها:</b> ${eye}</p>
    <h3>الفحوصات</h3><ul>${r.studies.map(s => html`<li>${EXAM[s]}</li>`)}</ul>
    <h3>شرح الطبيب</h3><p class="note">${r.patientNote.trim() || 'لم يكتب الطبيب شرحاً بعد.'}</p>
    ${r.include.treatment && (plan || fu) && html`<h3>الخطة</h3><ul>${plan && html`<li>${plan}</li>`}${fu && html`<li>موعد المتابعة بعد: ${fu}</li>`}</ul>`}
    <h3>راجع الطبيب فوراً إذا لاحظت</h3>
    <ul><li>ضعفاً مفاجئاً في النظر</li><li>ومضات ضوئية أو زيادة مفاجئة في الأجسام العائمة</li><li>ستارة أو ظلاً على جزء من مجال الرؤية</li><li>ألماً شديداً أو احمراراً شديداً بالعين</li></ul>
    <footer class="rpt-signature"><div></div><div>${r.exam.clinician}</div></footer>
    <p class="rpt-disclaimer">هذا الملخص للتوضيح ولا يغني عن التقرير الطبي أو استشارة الطبيب.</p>
  </article>`.toString();
}
