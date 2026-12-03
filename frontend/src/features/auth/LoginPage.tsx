import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Mail, Lock, Eye, EyeOff } from "lucide-react";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useLogin, useSession } from "@/hooks/useAuth";
import { messageFromApiError } from "@/api/client";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});
type FormData = z.infer<typeof schema>;

export function LoginPage() {
  const { data: session, isLoading } = useSession();
  const loginMutation = useLogin();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get("next") ?? "/dashboard";

  // Inline error shown inside the card (persists until cleared)
  const [formError, setFormError] = useState<string | null>(null);
  // Show / hide password toggle
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  useEffect(() => {
    if (!isLoading && session) {
      const dest =
        session.role === "super_admin" || session.role === "verifier"
          ? "/admin"
          : next;
      navigate(dest, { replace: true });
    }
  }, [session, isLoading, navigate, next]);

  const onSubmit = async (data: FormData) => {
    setFormError(null);
    try {
      const result = await loginMutation.mutateAsync(data);
      const dest =
        result.user.role === "super_admin" || result.user.role === "verifier"
          ? "/admin"
          : next;
      navigate(dest, { replace: true });
    } catch (err) {
      const msg = messageFromApiError(err);
      setFormError(msg);
    }
  };

  return (
    <PublicLayout>
      <div className="w-full max-w-sm relative z-10 animate-slide-up">
        {/* Heading */}
        <div className="flex flex-col items-center mb-8">
          <h1 className="heading-wide"><span className="accent">Log</span> In</h1>
          <p className="text-sm text-muted mt-3">Sign in to your account</p>
        </div>

        {/* Glass card */}
        <div className="card-glass p-8">
          {/* Inline error banner — persists in the card until next submit */}
          {formError && (
            <div className="mb-5 rounded-lg bg-red-500/10 border border-red-500/25 px-4 py-3 text-sm text-red-400">
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <Input
              label="Email address"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              autoFocus
              required
              leftIcon={<Mail className="h-4 w-4" />}
              error={errors.email?.message}
              {...register("email")}
            />

            <div className="space-y-1.5">
              <Input
                label="Password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your password"
                autoComplete="current-password"
                required
                leftIcon={<Lock className="h-4 w-4" />}
                rightIcon={
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((s) => !s)}
                    className="text-muted hover:text-content transition-colors focus:outline-none"
                    tabIndex={-1}
                  >
                    {showPassword
                      ? <EyeOff className="h-4 w-4" />
                      : <Eye className="h-4 w-4" />}
                  </button>
                }
                error={errors.password?.message}
                {...register("password")}
              />
              <div className="flex justify-end">
                <Link
                  to="/forgot-password"
                  className="text-xs text-brand-400 hover:text-brand-300 font-medium transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
            </div>

            <Button
              type="submit"
              className="w-full"
              size="lg"
              loading={loginMutation.isPending}
              disabled={loginMutation.isPending}
            >
              Sign in
            </Button>
          </form>

          <div className="mt-6 text-center">
            <p className="text-sm text-muted">
              Don&apos;t have an account?{" "}
              <Link
                to="/register"
                className="text-brand-400 hover:text-brand-300 font-medium transition-colors"
              >
                Sign up
              </Link>
            </p>
          </div>
        </div>

      </div>
    </PublicLayout>
  );
}
