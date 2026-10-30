import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStudentStore } from '@/hooks/use-student-store';
import { useAuthStore } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { GraduationCap, BookOpen, CheckCircle2, AlertCircle, CreditCard, Sparkles, Loader2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { openRazorpayCheckout } from '@/lib/razorpay';

interface Board {
  id: number;
  name: string;
}

interface Standard {
  id: number;
  name: string;
  boardId?: number;
}

export default function StudentBoardSelection() {
  const { token } = useAuthStore();
  const { toast } = useToast();
  
  const { 
    selectedBoardId, 
    selectedStandardId,
    setBoardAndStandard 
  } = useStudentStore();

  const [tempBoardId, setTempBoardId] = useState<number | null>(selectedBoardId);
  const [tempStandardId, setTempStandardId] = useState<number | null>(selectedStandardId);
  const [promoCode, setPromoCode] = useState("");
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  useEffect(() => {
    if (selectedBoardId) setTempBoardId(selectedBoardId);
    if (selectedStandardId) setTempStandardId(selectedStandardId);
  }, [selectedBoardId, selectedStandardId]);

  const { data: bootstrap, isLoading, isError } = useQuery({
    queryKey: ['student', 'bootstrap'],
    queryFn: async () => {
      const res = await fetch('/api/student/bootstrap', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to load curriculum');
      return (await res.json()) as {
        boards: Board[];
        standards: Standard[];
      };
    },
    enabled: !!token,
    staleTime: 60_000,
  });

  const { data: plansData } = useQuery({
    queryKey: ['student', 'plans'],
    queryFn: async () => {
      const res = await fetch('/api/plans', { headers: { Authorization: `Bearer ${token}` }});
      if (!res.ok) return { data: [] };
      return res.json();
    },
    enabled: !!token,
  });

  const boards = bootstrap?.boards ?? [];
  const standards = (bootstrap?.standards ?? []).filter(
    (s) => !tempBoardId || !s.boardId || s.boardId === tempBoardId
  );
  
  const allPlans = plansData?.data ?? [];
  const boardPlan = tempBoardId ? allPlans.find((p: any) => p.boardId === tempBoardId && p.isActive) : null;
  const isPromoValid = boardPlan && promoCode && boardPlan.promoCode && promoCode.toUpperCase() === String(boardPlan.promoCode).toUpperCase();
  const discountAmount = isPromoValid ? (boardPlan.price * boardPlan.discountPercent) / 100 : 0;
  const finalPrice = boardPlan ? Math.max(0, boardPlan.price - discountAmount) : 0;

  const handleSaveAndPay = async () => {
    if (!tempBoardId || !tempStandardId) {
      toast({ title: 'Please select both Board and Class', variant: 'destructive' });
      return;
    }

    const bName = boards.find((b) => b.id === tempBoardId)?.name || 'Board';
    const sName = standards.find((s) => s.id === tempStandardId)?.name || 'Class';

    if (!boardPlan) {
      setBoardAndStandard(tempBoardId, bName, tempStandardId, sName);
      toast({ title: 'Curriculum Updated!', description: `Active curriculum set to ${bName} • ${sName}.` });
      return;
    }

    setIsProcessingPayment(true);
    try {
      const orderRes = await fetch('/api/payments/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ planId: boardPlan.id, promoCode: isPromoValid ? promoCode : undefined })
      }).then(r => r.json());

      if (orderRes.error) throw new Error(orderRes.error);

      if (orderRes.amountInPaise === 0) {
        // Free plan or 100% discount
        setBoardAndStandard(tempBoardId, bName, tempStandardId, sName);
        toast({ title: 'Curriculum Updated!', description: `Successfully activated ${boardPlan.name}.` });
        setIsProcessingPayment(false);
        return;
      }

      await openRazorpayCheckout({
        key: orderRes.keyId,
        amount: orderRes.amountInPaise,
        currency: orderRes.currency,
        name: "KPark Education",
        description: `Subscription: ${boardPlan.name}`,
        order_id: orderRes.orderId,
        handler: async (response) => {
          const verifyRes = await fetch('/api/payments/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(response)
          }).then(r => r.json());

          if (verifyRes.success) {
            setBoardAndStandard(tempBoardId, bName, tempStandardId, sName);
            toast({ title: 'Payment Successful!', description: `Curriculum updated and subscribed to ${boardPlan.name}.` });
          } else {
            toast({ title: 'Payment Verification Failed', description: verifyRes.error, variant: 'destructive' });
          }
          setIsProcessingPayment(false);
        },
        onDismiss: () => {
           setIsProcessingPayment(false);
        }
      });
    } catch (e: any) {
      toast({ title: 'Payment Error', description: e.message, variant: 'destructive' });
      setIsProcessingPayment(false);
    }
  };

  if (isError) {
    return (
      <div className="space-y-6 max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold tracking-tight">Curriculum Selection</h1>
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>Failed to load boards and standards. Please try again later.</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pb-10 space-y-6 animate-in fade-in duration-500">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Curriculum Selection</h1>
          <p className="text-sm text-muted-foreground mt-1">Personalize your learning experience.</p>
        </div>
        <Button 
          onClick={handleSaveAndPay} 
          disabled={!tempBoardId || !tempStandardId || isProcessingPayment || (!boardPlan && tempBoardId === selectedBoardId && tempStandardId === selectedStandardId)}
          size="sm"
          className="rounded-full px-6 shadow-sm"
        >
          {isProcessingPayment ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
          {boardPlan ? `Pay ₹${finalPrice} & Save` : 'Save Changes'}
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-8 mt-6">
          <div className="space-y-3">
            <Skeleton className="h-6 w-40" />
            <div className="flex gap-3"><Skeleton className="h-10 w-32 rounded-full" /><Skeleton className="h-10 w-40 rounded-full" /></div>
          </div>
        </div>
      ) : (
        <div className="space-y-8 mt-6 bg-card border rounded-2xl p-6 shadow-sm">
          
          {/* Board Selection */}
          <div className="space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2 text-foreground">
              <GraduationCap className="h-4 w-4 text-primary" />
              1. Select your Board
            </h2>
            <div className="flex flex-wrap gap-3">
              {boards.map(b => (
                <button
                  key={b.id}
                  onClick={() => {
                    setTempBoardId(b.id);
                    setTempStandardId(null);
                    setPromoCode("");
                  }}
                  className={`px-4 py-2 text-sm font-medium rounded-full border transition-all duration-200 flex items-center gap-2
                    ${tempBoardId === b.id 
                      ? 'bg-primary text-primary-foreground border-primary shadow-md hover:bg-primary/90' 
                      : 'bg-background hover:bg-muted border-border/60 text-foreground hover:border-primary/40'
                    }`}
                >
                  {b.name}
                  {tempBoardId === b.id && <CheckCircle2 className="h-4 w-4" />}
                </button>
              ))}
              {boards.length === 0 && <span className="text-sm text-muted-foreground">No boards available.</span>}
            </div>
          </div>

          {/* Standard Selection */}
          <div className={`space-y-4 transition-all duration-300 ${!tempBoardId ? 'opacity-40 pointer-events-none' : ''}`}>
            <h2 className="text-base font-bold flex items-center gap-2 text-foreground">
              <BookOpen className="h-4 w-4 text-primary" />
              2. Select your Class
            </h2>
            <div className="flex flex-wrap gap-3">
              {standards.map(s => (
                <button
                  key={s.id}
                  onClick={() => setTempStandardId(s.id)}
                  className={`px-5 py-2 text-sm font-medium rounded-full border transition-all duration-200 flex items-center gap-2
                    ${tempStandardId === s.id 
                      ? 'bg-primary text-primary-foreground border-primary shadow-md hover:bg-primary/90' 
                      : 'bg-background hover:bg-muted border-border/60 text-foreground hover:border-primary/40'
                    }`}
                >
                  {s.name}
                  {tempStandardId === s.id && <CheckCircle2 className="h-4 w-4" />}
                </button>
              ))}
              {tempBoardId && standards.length === 0 && (
                <span className="text-sm text-muted-foreground">No classes available for this board.</span>
              )}
            </div>
          </div>
          
          {/* Subscription Plan Checkout Preview */}
          {boardPlan && tempStandardId && (
             <div className="mt-8 pt-8 border-t space-y-4 animate-in slide-in-from-bottom-4">
                <h2 className="text-base font-bold flex items-center gap-2 text-foreground">
                  <CreditCard className="h-4 w-4 text-primary" />
                  3. Subscription Required
                </h2>
                <div className="flex flex-col md:flex-row gap-6 items-start">
                   <div className="flex-1 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-2xl p-6 text-white shadow-lg relative overflow-hidden">
                      <div className="absolute top-0 right-0 p-4 opacity-10"><Sparkles className="h-24 w-24" /></div>
                      <h3 className="text-xl font-bold mb-1">{boardPlan.name}</h3>
                      <p className="text-blue-100 text-sm mb-4">Unlimited access to {boards.find(b=>b.id===tempBoardId)?.name} curriculum.</p>
                      
                      <div className="flex items-end gap-2 mt-6">
                        <span className="text-3xl font-extrabold">₹{finalPrice}</span>
                        {isPromoValid && <span className="text-sm line-through text-blue-200 mb-1">₹{boardPlan.price}</span>}
                        <span className="text-sm text-blue-200 mb-1">/ {boardPlan.durationDays || 365} Days</span>
                      </div>
                   </div>
                   
                   <div className="w-full md:w-1/3 space-y-3">
                      <label className="text-sm font-medium text-foreground">Have a promo code?</label>
                      <div className="flex gap-2">
                        <Input 
                          placeholder="Enter code" 
                          value={promoCode} 
                          onChange={(e) => setPromoCode(e.target.value)}
                          className={isPromoValid ? 'border-emerald-500 bg-emerald-500/10 focus-visible:ring-emerald-500' : ''}
                        />
                      </div>
                      {isPromoValid && (
                        <p className="text-xs text-emerald-600 font-medium flex items-center gap-1 mt-1">
                          <CheckCircle2 className="h-3 w-3" /> Code applied! {boardPlan.discountPercent}% off.
                        </p>
                      )}
                      {promoCode.length > 0 && !isPromoValid && promoCode.length > 3 && (
                        <p className="text-xs text-destructive mt-1">Invalid promo code.</p>
                      )}
                   </div>
                </div>
             </div>
          )}

        </div>
      )}
    </div>
  );
}
