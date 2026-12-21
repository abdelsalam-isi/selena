import { useTranslation } from "react-i18next";

// Honest stub for every foundation page (PLAN.md §6 stage 1):
// the page title + what it is + a clear "not connected yet" state.
// Never demo data presented as real, never invented lists or numbers.
interface PageStubProps {
  descriptionKey: string;
  titleKey: string;
}

export function PageStub({ descriptionKey, titleKey }: PageStubProps) {
  const { t } = useTranslation();
  return (
    <section className="animate-fade-in mx-auto flex max-w-2xl flex-col gap-4 px-6 py-10">
      <h1 className="font-display text-title font-bold text-gold-light">{t(titleKey)}</h1>
      <p className="text-body text-text-muted">{t(descriptionKey)}</p>
      <p className="inline-flex w-fit items-center gap-2 rounded-md border border-border-gold bg-warning-bg px-3 py-1.5 text-small text-warning">
        <span aria-hidden="true">●</span>
        {t("common.notConnected")} — {t("page.notConnectedNote")}
      </p>
    </section>
  );
}
