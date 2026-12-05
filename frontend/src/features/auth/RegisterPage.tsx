import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Mail, Lock, User, AtSign, Phone, Gift, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { AUTH_KEY } from "@/hooks/useAuth";
import { useSession } from "@/hooks/useAuth";
import { register as registerUser } from "@/api/auth";
import { setToken } from "@/lib/authToken";
import { resolveReferral } from "@/api/referral";
import { useToast } from "@/components/ui/Toast";
import { messageFromApiError } from "@/api/client";
import { SessionUser } from "@/types";
import { normalizePhone, USERNAME_RE } from "@/lib/phone";

const schema = z
  .object({
    full_name: z.string().min(2, "Name must be at least 2 characters").max(100),
    username: z
      .string()
      .trim()
      .regex(USERNAME_RE, "Start with a letter; 3–30 letters, numbers, dots or underscores"),
    email: z.string().trim().email("Enter a valid email address").optional().or(z.literal("")),
    phone: z
      .string()
      .min(1, "Mobile number is required")
      .refine((v) => normalizePhone(v) !== null, "Enter a valid mobile number"),
    password: z
      .string()
      .min(8, "At least 8 characters")
      .regex(/[A-Z]/, "Must include an uppercase letter")
      .regex(/[a-z]/, "Must include a lowercase letter")
      .regex(/\d/, "Must include a number"),
    confirm_password: z.string(),
    referral_code: z.string().trim().min(1, "A referral code is required to join"),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: "Passwords do not match",
    path: ["confirm_password"],
  });

type FormData = z.infer<typeof schema>;

/** States for the referral-code field when a ?ref= param is present. */
type RefState = "idle" | "resolving" | "resolved" | "invalid";

export function RegisterPage() {
  const { data: session, isLoading } = useSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const refCode = searchParams.get("ref") ?? "";

  // Referral resolution state machine
  const [refState, setRefState] = useState<RefState>(refCode ? "resolving" : "idle");
  const [sponsorName, setSponsorName] = useState<string | null>(null);

  // Inline error shown inside the card (persists until next submit attempt)
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { referral_code: refCode },
  });

  // Redirect already-logged-in users away from the register page
  useEffect(() => {
    if (!isLoading && session) {
      navigate("/dashboard", { replace: true });
    }
  }, [session, isLoading, navigate]);

  // Resolve the referral code from the URL, if present
  useEffect(() => {
    if (!refCode) return;

    let cancelled = false;

    setRefState("resolving");
    setValue("referral_code", refCode);

    resolveReferral(refCode)
      .then((result) => {
        if (cancelled) return;
        if (result.valid && result.sponsor_name) {
          setSponsorName(result.sponsor_name);
          setRefState("resolved");
        } else {
          setRefState("invalid");
        }
      })
      .catch(() => {
        if (!cancelled) setRefState("invalid");
      });

    return () => {
      cancelled = true;
    };
  }, [refCode, setValue]);

  const mutation = useMutation({
    mutationFn: (data: FormData) =>
      registerUser({
        email: data.email || undefined,
        username: data.username,
        password: data.password,
        full_name: data.full_name,
        phone: data.phone,
        referral_code: data.referral_code,
      }),
    onSuccess: (data) => {
      setToken(data.token);
      queryClient.setQueryData(AUTH_KEY, {
        userId: data.user.id,
        role: data.user.role,
        email: data.user.email,
      } satisfies SessionUser);
      navigate("/dashboard", { replace: true });
    },
  });

  const onSubmit = async (data: FormData) => {
    setFormError(null);
    try {
      await mutation.mutateAsync(data);
    } catch (err) {
      const msg = messageFromApiError(err, "Registration failed. Please try again.");
      // Persistent inline banner + toast — so the error doesn't vanish
      setFormError(msg);
      toast({ title: "Registration failed", description: msg, variant: "error" });
    }
  };

  // Referral-field is locked (readOnly) only when the code resolved successfully.
  // Invalid / idle → editable so the user is never trapped.
  const referralLocked = refState === "resolved";
  const referralReadOnly = refState === "resolving" || refState === "resolved";

  // Inline hint shown below the referral field
  const referralHint =
    refState === "resolving" ? undefined : // shown via rightIcon spinner
    refState === "resolved" ? undefined :  // shown via green banner below
    refState === "invalid" ? "Referral code not found — you can edit or clear it" :
    "Required — enter the code of the member who referred you";

  return (
    <PublicLayout>
      <div className="w-full max-w-md relative z-10 animate-slide-up">
        {/* Heading */}
        <div className="flex flex-col items-center mb-8">
          <h1 className="heading-wide"><span className="accent">Create</span> Account</h1>
          <p className="text-sm text-muted mt-3">
            Start investing in gold and silver today
          </p>
        </div>

        {/* Glass card */}
        <div className="card-glass p-8">
          {/* Inline error banner — persists in the card until next submit */}
          {formError && (
            <div className="mb-5 rounded-lg bg-red-500/10 border border-red-500/25 px-4 py-3 text-sm text-red-400">
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Input
              label="Full name"
              type="text"
              placeholder="Your full name"
              autoComplete="name"
              required
              leftIcon={<User className="h-4 w-4" />}
              error={errors.full_name?.message}
              {...register("full_name")}
            />

            <Input
              label="Username"
              type="text"
              placeholder="Choose a username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              leftIcon={<AtSign className="h-4 w-4" />}
              hint="You will sign in with this username or your mobile number"
              error={errors.username?.message}
              {...register("username")}
            />

            <Input
              label="Mobile number"
              type="tel"
              placeholder="98765 43210"
              autoComplete="tel"
              required
              leftIcon={<Phone className="h-4 w-4" />}
              error={errors.phone?.message}
              {...register("phone")}
            />

            <Input
              label="Email address"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              leftIcon={<Mail className="h-4 w-4" />}
              hint="Optional"
              error={errors.email?.message}
              {...register("email")}
            />

            <Input
              label="Password"
              type="password"
              placeholder="Create a strong password"
              autoComplete="new-password"
              required
              leftIcon={<Lock className="h-4 w-4" />}
              hint="Min 8 characters, uppercase, lowercase, number"
              error={errors.password?.message}
              {...register("password")}
            />

            <Input
              label="Confirm password"
              type="password"
              placeholder="Re-enter password"
              autoComplete="new-password"
              required
              leftIcon={<Lock className="h-4 w-4" />}
              error={errors.confirm_password?.message}
              {...register("confirm_password")}
            />

            {/* Referral code — locked when resolved, editable when invalid/idle */}
            <div>
              <Input
                label="Referral code"
                type="text"
                placeholder="Enter your sponsor's code"
                required
                leftIcon={<Gift className="h-4 w-4" />}
                rightIcon={
                  refState === "resolving" ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted" />
                  ) : refState === "resolved" ? (
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                  ) : refState === "invalid" && refCode ? (
                    <AlertCircle className="h-4 w-4 text-red-400" />
                  ) : undefined
                }
                hint={referralHint}
                error={errors.referral_code?.message}
                readOnly={referralReadOnly}
                className={referralLocked ? "cursor-default select-none" : undefined}
                {...register("referral_code")}
              />

              {/* Sponsor confirmation banner */}
              {refState === "resolved" && sponsorName && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-green-500">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Referred by <span className="font-medium">{sponsorName}</span>
                </p>
              )}
              {refState === "invalid" && refCode && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-red-400">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  Referral code not found — you can edit or clear it
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="w-full mt-2"
              size="lg"
              loading={mutation.isPending}
            >
              Create account
            </Button>
          </form>

          <div className="mt-6 text-center">
            <p className="text-sm text-muted">
              Already have an account?{" "}
              <Link
                to="/login"
                className="text-brand-400 hover:text-brand-300 font-medium transition-colors"
              >
                Sign in
              </Link>
            </p>
          </div>
        </div>

      </div>
    </PublicLayout>
  );
}
