/**
 * Floating contact buttons (bottom-right): WhatsApp + email support.
 * Driven entirely by admin settings (general.support_phone / support_email) —
 * nothing renders when they're unset, and no number is hard-coded.
 */
import { Headset, MessageCircle } from "lucide-react";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { cn } from "@/lib/utils";

/** wa.me wants digits only, country code included (e.g. 919876543210). */
function whatsappHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

export function FloatingSupport({ className }: { className?: string }) {
  const { data: config } = usePublicConfig();
  const wa = config?.support_phone ? whatsappHref(config.support_phone) : null;
  const mail = config?.support_email ? `mailto:${config.support_email}` : null;
  if (!wa && !mail) return null;

  return (
    <div className={cn("fixed right-4 bottom-5 z-40 flex flex-col gap-3", className)}>
      {wa && (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Chat with support on WhatsApp"
          className="h-12 w-12 rounded-full bg-[#25D366] text-white shadow-lg flex items-center justify-center hover:scale-105 transition-transform"
        >
          <MessageCircle className="h-6 w-6" />
        </a>
      )}
      {mail && (
        <a
          href={mail}
          aria-label="Email support"
          className="h-12 w-12 rounded-full bg-brand-500 text-white shadow-lg flex items-center justify-center hover:scale-105 transition-transform"
        >
          <Headset className="h-6 w-6" />
        </a>
      )}
    </div>
  );
}
