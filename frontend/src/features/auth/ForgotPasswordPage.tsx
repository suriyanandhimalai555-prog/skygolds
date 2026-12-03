import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link } from "react-router-dom";
import { User, ArrowLeft, CheckCircle } from "lucide-react";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useForgotPassword } from "@/hooks/useAuth";
import { ApiError } from "@/api/client";
import { parseLoginIdentifier } from "@/lib/phone";

const schema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, "Enter your username or mobile number")
    .refine((v) => parseLoginIdentifier(v) !== null, "Enter a valid username or mobile number"),
  note: z.string().max(500).optional(),
});
type FormData = z.infer<typeof schema>;

export function ForgotPasswordPage() {
  const mutation = useForgotPassword();
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async (data: FormData) => {
    setFormError(null);
    try {
      await mutation.mutateAsync({ identifier: data.identifier, note: data.note });
      setSubmitted(true);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Something went wrong. Please try again.";
      setFormError(msg);
    }
  };

  return (
    <PublicLayout>
      <div className="w-full max-w-sm relative z-10 animate-slide-up">
        {/* Heading */}
        <div className="flex flex-col items-center mb-8">
          <h1 className="heading-wide"><span className="accent">Reset</span> Password</h1>
          <p className="text-sm text-muted mt-1.5 text-center">
            Submit a request and an administrator will contact you
          </p>
        </div>

        <div className="card-glass p-8">
          {submitted ? (
            /* ── Success state ── */
            <div className="flex flex-col items-center text-center space-y-4 py-2">
              <div className="h-12 w-12 rounded-full bg-green-500/15 flex items-center justify-center ring-1 ring-green-500/30">
                <CheckCircle className="h-6 w-6 text-green-400" />
              </div>
              <div>
                <p className="font-semibold text-content mb-1">Request received</p>
                <p className="text-sm text-muted leading-relaxed">
                  An administrator will reset your password and contact you shortly.
                  For urgent help, reach our support team directly.
                </p>
              </div>
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-sm text-brand-400 hover:text-brand-300 font-medium transition-colors mt-2"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to sign in
              </Link>
            </div>
          ) : (
            /* ── Form state ── */
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
              {/* Inline error banner */}
              {formError && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/25 px-4 py-3 text-sm text-red-400">
                  {formError}
                </div>
              )}

              <Input
                label="Username or mobile number"
                type="text"
                placeholder="Username or mobile number"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                leftIcon={<User className="h-4 w-4" />}
                error={errors.identifier?.message}
                {...register("identifier")}
              />

              <div>
                <label className="block text-sm font-medium text-content mb-1.5">
                  Note <span className="text-muted font-normal">(optional)</span>
                </label>
                <textarea
                  className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500/50 transition-colors"
                  rows={3}
                  placeholder="Any context that helps the admin identify your account…"
                  {...register("note")}
                />
                {errors.note && (
                  <p className="mt-1 text-xs text-red-400">{errors.note.message}</p>
                )}
              </div>

              <Button
                type="submit"
                className="w-full"
                size="lg"
                loading={mutation.isPending}
                disabled={mutation.isPending}
              >
                Submit reset request
              </Button>

              <div className="text-center">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-content transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to sign in
                </Link>
              </div>
            </form>
          )}
        </div>

      </div>
    </PublicLayout>
  );
}
