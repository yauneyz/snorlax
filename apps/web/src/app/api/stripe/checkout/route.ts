import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/require-user";
import { captureException } from "@/lib/sentry";
import { createCheckoutSession } from "@/lib/stripe/checkout";
import { getSubscriptionDetailForUser } from "@/lib/stripe/subscription";
import { checkoutSchema } from "@/lib/zod/checkout";
import { track } from "@/server/analytics/track";
import { AlreadyLifetimePurchaseError } from "@talysman/billing-server";

export async function POST(request: NextRequest) {
  const user = await requireUser();
  const body = await request.json().catch(() => null);
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", issues: parsed.error.issues }, { status: 400 });
  }
  try {
    // The pricing page is static and no longer knows who is looking at it, so a current Pro
    // subscriber can click a recurring plan. Refuse here rather than open a second subscription.
    if (parsed.data.price !== "lifetime") {
      const detail = await getSubscriptionDetailForUser(user.id);
      if (detail?.plan === "pro") {
        return NextResponse.json(
          { error: "You're already on Pro. Manage billing from your account page." },
          { status: 409 },
        );
      }
    }
    void track({
      event: "checkout_started",
      source: "server",
      userId: user.id,
      props: { price: parsed.data.price, surface: "web" },
    });
    const { url } = await createCheckoutSession({
      userId: user.id,
      userEmail: user.email ?? "",
      price: parsed.data.price,
    });
    return NextResponse.json({ url });
  } catch (err) {
    if (err instanceof AlreadyLifetimePurchaseError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    // Internal details (profile lookups, Stripe errors) go to Sentry, not the client.
    await captureException(err, { userId: user.id, route: "stripe/checkout" });
    return NextResponse.json({ error: "Checkout failed — please try again" }, { status: 500 });
  }
}
