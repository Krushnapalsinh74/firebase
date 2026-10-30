import React from 'react';
import { useLocation } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useLogin } from '@workspace/api-client-react';
import { useAuthStore } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { 
  Form, 
  FormControl, 
  FormField, 
  FormItem, 
  FormLabel, 
  FormMessage 
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ShieldCheck, Lock } from 'lucide-react';

const loginSchema = z.object({
  email: z.string().email({ message: "Invalid email address" }),
  password: z.string().min(6, { message: "Password must be at least 6 characters" }),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const setToken = useAuthStore((s) => s.setToken);
  const setUser = useAuthStore((s) => s.setUser);
  const { toast } = useToast();
  
  const loginMutation = useLogin();

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onLoginSubmit = (data: LoginFormValues) => {
    loginMutation.mutate({ data }, {
      onSuccess: (res) => {
        if (res.user?.role === 'student') {
          toast({ 
            variant: "destructive", 
            title: "Access Restricted", 
            description: "Student accounts cannot access the admin panel. Please use the student portal." 
          });
          return;
        }
        setToken(res.token);
        setUser(res.user);
        setLocation('/dashboard');
        toast({ title: "Welcome back", description: "Successfully logged in to Admin Portal." });
      },
      onError: (err: any) => {
        toast({ variant: "destructive", title: "Login failed", description: err?.message || "Invalid credentials." });
      }
    });
  };

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-background">
      {/* Visual Side */}
      <div className="hidden md:flex flex-1 flex-col justify-between bg-zinc-950 p-12 text-zinc-50 relative overflow-hidden">
        <div className="absolute inset-0 z-0 opacity-20 pointer-events-none">
          <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary rounded-full blur-[128px]" />
          <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-blue-600 rounded-full blur-[128px]" />
        </div>
        
        <div className="relative z-10">
          <div className="bg-white rounded-xl px-4 py-2 inline-block shadow-md mb-4">
            <img src="/logo.png" alt="Knowledge Park" className="h-10 w-auto object-contain" />
          </div>
        </div>
        
        <div className="relative z-10 max-w-lg">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-primary/20 text-blue-400 mb-4 border border-blue-500/30">
            <ShieldCheck className="w-3.5 h-3.5" />
            Administrative Control Center
          </div>
          <h2 className="text-4xl font-bold tracking-tight mb-4 leading-tight">
            Comprehensive Management for Question Banks & Exams.
          </h2>
          <p className="text-zinc-400 text-base leading-relaxed">
            Manage your question repository, generate AI-powered mock tests, configure subscription tiers, and review student performance analytics.
          </p>
        </div>
        
        <div className="relative z-10 text-sm text-zinc-500 flex items-center justify-between">
          <span>&copy; {new Date().getFullYear()} Knowledge Park IT</span>
          <span className="text-xs bg-zinc-900 border border-zinc-800 px-2 py-0.5 rounded">v2.4 Admin</span>
        </div>
      </div>

      {/* Form Side */}
      <div className="flex-1 flex items-center justify-center p-8 md:p-12 lg:p-24 relative bg-card">
        <div className="w-full max-w-md flex flex-col justify-center space-y-8">
          <div className="md:hidden flex justify-center mb-4">
            <img src="/logo.png" alt="Knowledge Park" className="h-12 w-auto object-contain" />
          </div>
          
          <div className="text-center md:text-left space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20">
              <Lock className="w-3 h-3" />
              Admin Portal
            </div>
            <h2 className="text-3xl font-bold tracking-tight">Admin Sign In</h2>
            <p className="text-muted-foreground text-sm">
              Enter your administrator or sub-admin credentials to continue.
            </p>
          </div>

          <Form {...loginForm}>
            <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-5">
              <FormField
                control={loginForm.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Admin Email</FormLabel>
                    <FormControl>
                      <Input placeholder="admin@kpark.edu" type="email" autoComplete="email" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={loginForm.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Password</FormLabel>
                    <FormControl>
                      <Input placeholder="••••••••" type="password" autoComplete="current-password" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button type="submit" className="w-full h-11 text-base font-semibold" disabled={loginMutation.isPending}>
                {loginMutation.isPending ? "Signing in..." : "Sign in to Admin"}
              </Button>
            </form>
          </Form>

          <div className="pt-4 border-t border-border text-center text-xs text-muted-foreground">
            Looking for the Student Portal?{" "}
            <a href="/" className="text-primary font-medium hover:underline">
              Go to Student Portal &rarr;
            </a>
          </div>

        </div>
      </div>
    </div>
  );
}
