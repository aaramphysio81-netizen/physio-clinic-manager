// File: client/src/components/BackButton.tsx
import { useLocation } from "wouter";
import { ArrowLeft } from "lucide-react";

interface BackButtonProps {
  fallbackHref?: string;
  label?: string;
}

export function BackButton({
  fallbackHref = "/",
  label = "Back",
}: BackButtonProps) {
  const [pathname, navigate] = useLocation();

  // Optional: hide on the main home/dashboard page
  if (pathname === "/") return null;

  const handleBack = () => {
    // If the user opened this tab directly with no prior history, go to fallback
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
    } else {
      navigate(fallbackHref);
    }
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 active:scale-[0.99]"
    >
      <ArrowLeft className="h-4 w-4" />
      <span>{label}</span>
    </button>
  );
}

export default BackButton;