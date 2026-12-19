/**
 * Hand-maintained Database type for the Supabase admin client. Keeps just
 * enough shape for our tables + view. If the schema grows, regenerate
 * with `supabase gen types typescript --project-id <ref>` and replace this.
 */
import type {
  ActiveEntitlementRow,
  AffiliatePayoutRow,
  AffiliateReferralRow,
  AffiliateRow,
  AnalyticsActiveDailyRow,
  AnalyticsActiveDayRow,
  AnalyticsDauRow,
  AnalyticsChannelFunnelRow,
  AnalyticsEngagementDailyRow,
  AnalyticsEventResolvedRow,
  AnalyticsEventRow,
  AnalyticsFunnelRow,
  AnalyticsFunnelSummaryRow,
  AnalyticsIdentityRow,
  AnalyticsIgnoredPersonRow,
  AnalyticsIgnoredUserRow,
  AnalyticsInstallHealthRow,
  AnalyticsReleaseHealthRow,
  AnalyticsPersonRow,
  AnalyticsRetentionCohortRow,
  AnalyticsRevenueSummaryRow,
  AnalyticsUsageDailyRow,
  AnalyticsUsageResolvedRow,
  AnalyticsLandingFunnelRow,
  AnalyticsBlogPostRow,
  AnalyticsBlogTouchRow,
  AnalyticsTrailOutcomeRow,
  AnalyticsVisitorBreakdownRow,
  CompCodeRow,
  EntitlementGrantRow,
  LifetimePurchaseRow,
  ProfileRow,
  SmartFilterJudgeUsageRow,
  StripeEventRow,
  SubscriptionRow,
  EntitledDeviceRow,
  InsightsPushDeviceRow,
  AppMessageRow,
  AppMessageReceiptRow,
} from "./types";

/** Matches what `supabase gen types` emits, so a future regeneration is a clean swap. */
export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: Partial<ProfileRow> & Pick<ProfileRow, "id" | "email">;
        Update: Partial<ProfileRow>;
        Relationships: [];
      };
      subscriptions: {
        Row: SubscriptionRow;
        Insert: Omit<SubscriptionRow, "created_at" | "updated_at"> &
          Partial<Pick<SubscriptionRow, "created_at" | "updated_at">>;
        Update: Partial<SubscriptionRow>;
        Relationships: [];
      };
      entitlement_grants: {
        Row: EntitlementGrantRow;
        Insert: Omit<EntitlementGrantRow, "granted_at" | "plan"> &
          Partial<Pick<EntitlementGrantRow, "granted_at" | "plan">>;
        Update: Partial<EntitlementGrantRow>;
        Relationships: [];
      };
      lifetime_purchases: {
        Row: LifetimePurchaseRow;
        Insert: Pick<LifetimePurchaseRow, "checkout_session_id" | "user_id"> &
          Partial<Omit<LifetimePurchaseRow, "checkout_session_id" | "user_id">>;
        Update: Partial<LifetimePurchaseRow>;
        Relationships: [];
      };
      comp_codes: {
        Row: CompCodeRow;
        Insert: Omit<CompCodeRow, "id" | "created_at" | "redemption_count" | "max_redemptions"> &
          Partial<Pick<CompCodeRow, "id" | "created_at" | "redemption_count" | "max_redemptions">>;
        Update: Partial<CompCodeRow>;
        Relationships: [];
      };
      stripe_events: {
        Row: StripeEventRow;
        Insert: Omit<StripeEventRow, "processed_at"> &
          Partial<Pick<StripeEventRow, "processed_at">>;
        Update: Partial<StripeEventRow>;
        Relationships: [];
      };
      entitled_devices: {
        Row: EntitledDeviceRow;
        Insert: Pick<EntitledDeviceRow, "user_id" | "device_id"> & Partial<EntitledDeviceRow>;
        Update: Partial<EntitledDeviceRow>;
        Relationships: [];
      };
      insights_push_devices: {
        Row: InsightsPushDeviceRow;
        Insert: Pick<InsightsPushDeviceRow, "token"> & Partial<InsightsPushDeviceRow>;
        Update: Partial<InsightsPushDeviceRow>;
        Relationships: [];
      };
      app_messages: {
        Row: AppMessageRow;
        Insert: Pick<AppMessageRow, "title" | "body"> & Partial<AppMessageRow>;
        Update: Partial<AppMessageRow>;
        Relationships: [];
      };
      affiliates: {
        Row: AffiliateRow;
        Insert: Pick<AffiliateRow, "slug" | "name"> & Partial<AffiliateRow>;
        Update: Partial<Omit<AffiliateRow, "id" | "slug">>;
        Relationships: [];
      };
      affiliate_payouts: {
        Row: AffiliatePayoutRow;
        Insert: Pick<AffiliatePayoutRow, "affiliate_id" | "amount_cents"> &
          Partial<AffiliatePayoutRow>;
        Update: Partial<AffiliatePayoutRow>;
        Relationships: [];
      };
      app_message_receipts: {
        Row: AppMessageReceiptRow;
        Insert: Pick<AppMessageReceiptRow, "message_id" | "device_id"> &
          Partial<AppMessageReceiptRow>;
        Update: Partial<AppMessageReceiptRow>;
        Relationships: [];
      };
      analytics_persons: {
        Row: AnalyticsPersonRow;
        Insert: Partial<AnalyticsPersonRow>;
        Update: Partial<AnalyticsPersonRow>;
        Relationships: [];
      };
      analytics_identities: {
        Row: AnalyticsIdentityRow;
        Insert: Omit<AnalyticsIdentityRow, "first_seen_at"> &
          Partial<Pick<AnalyticsIdentityRow, "first_seen_at">>;
        Update: Partial<AnalyticsIdentityRow>;
        Relationships: [];
      };
      analytics_ignored_users: {
        Row: AnalyticsIgnoredUserRow;
        Insert: Pick<AnalyticsIgnoredUserRow, "user_id"> & Partial<AnalyticsIgnoredUserRow>;
        Update: Partial<AnalyticsIgnoredUserRow>;
        Relationships: [];
      };
      analytics_ignored_persons: {
        Row: AnalyticsIgnoredPersonRow;
        Insert: Pick<AnalyticsIgnoredPersonRow, "person_id"> & Partial<AnalyticsIgnoredPersonRow>;
        Update: Partial<AnalyticsIgnoredPersonRow>;
        Relationships: [];
      };
      analytics_events: {
        // `id` is `generated always as identity` and `received_at` defaults to now(), so
        // neither is ever supplied by the writer.
        Row: AnalyticsEventRow;
        Insert: Omit<AnalyticsEventRow, "id" | "received_at" | "props"> &
          Partial<Pick<AnalyticsEventRow, "received_at" | "props">>;
        Update: Partial<Omit<AnalyticsEventRow, "id">>;
        Relationships: [];
      };
      analytics_usage_daily: {
        Row: AnalyticsUsageDailyRow;
        Insert: Pick<
          AnalyticsUsageDailyRow,
          "device_id" | "local_date" | "tz_offset_minutes" | "platform"
        > &
          Partial<AnalyticsUsageDailyRow>;
        Update: Partial<AnalyticsUsageDailyRow>;
        Relationships: [];
      };
      analytics_active_days: {
        Row: AnalyticsActiveDayRow;
        Insert: Pick<AnalyticsActiveDayRow, "device_id" | "utc_date" | "kind"> &
          Partial<AnalyticsActiveDayRow>;
        Update: Partial<AnalyticsActiveDayRow>;
        Relationships: [];
      };
      smart_filter_judge_usage: {
        Row: SmartFilterJudgeUsageRow;
        Insert: Pick<SmartFilterJudgeUsageRow, "user_id" | "usage_date"> &
          Partial<SmartFilterJudgeUsageRow>;
        Update: Partial<SmartFilterJudgeUsageRow>;
        Relationships: [];
      };
    };
    Views: {
      affiliate_referrals: {
        Row: AffiliateReferralRow;
        Relationships: [];
      };
      active_subscriptions: {
        Row: SubscriptionRow;
        Relationships: [];
      };
      active_entitlements: {
        Row: ActiveEntitlementRow;
        Relationships: [];
      };
      analytics_events_resolved: {
        Row: AnalyticsEventResolvedRow;
        Relationships: [];
      };
      analytics_dev_events_resolved: {
        Row: AnalyticsEventResolvedRow;
        Relationships: [];
      };
      analytics_usage_resolved: {
        Row: AnalyticsUsageResolvedRow;
        Relationships: [];
      };
      analytics_dev_usage_resolved: {
        Row: AnalyticsUsageResolvedRow;
        Relationships: [];
      };
      analytics_funnel: {
        Row: AnalyticsFunnelRow;
        Relationships: [];
      };
      analytics_dev_funnel: {
        Row: AnalyticsFunnelRow;
        Relationships: [];
      };
      analytics_active_resolved: {
        Row: AnalyticsActiveDayRow & { person_id: string | null };
        Relationships: [];
      };
      analytics_dev_active_resolved: {
        Row: AnalyticsActiveDayRow & { person_id: string | null };
        Relationships: [];
      };
      analytics_active_daily: {
        Row: AnalyticsActiveDailyRow;
        Relationships: [];
      };
      analytics_dev_active_daily: {
        Row: AnalyticsActiveDailyRow;
        Relationships: [];
      };
      analytics_dau: {
        Row: AnalyticsDauRow;
        Relationships: [];
      };
      analytics_dev_dau: {
        Row: AnalyticsDauRow;
        Relationships: [];
      };
      analytics_channel_funnel: {
        Row: AnalyticsChannelFunnelRow;
        Relationships: [];
      };
      analytics_dev_channel_funnel: {
        Row: AnalyticsChannelFunnelRow;
        Relationships: [];
      };
      analytics_landing_funnel: {
        Row: AnalyticsLandingFunnelRow;
        Relationships: [];
      };
      analytics_dev_landing_funnel: {
        Row: AnalyticsLandingFunnelRow;
        Relationships: [];
      };
      analytics_blog_touch: {
        Row: AnalyticsBlogTouchRow;
        Relationships: [];
      };
      analytics_blog_posts: {
        Row: AnalyticsBlogPostRow;
        Relationships: [];
      };
      analytics_dev_blog_posts: {
        Row: AnalyticsBlogPostRow;
        Relationships: [];
      };
      analytics_person_trail: {
        Row: {
          person_id: string;
          user_id: string | null;
          first_seen_at: string;
          source: string;
          source_kind: string;
          landing_path: string | null;
          blog: string | null;
          blog_first: string | null;
          blog_cta: string | null;
          blog_at: string | null;
          affiliate: string | null;
          affiliate_at: string | null;
          journey: string;
        };
        Relationships: [];
      };
      analytics_trail_outcomes: {
        Row: AnalyticsTrailOutcomeRow;
        Relationships: [];
      };
      analytics_dev_trail_outcomes: {
        Row: AnalyticsTrailOutcomeRow;
        Relationships: [];
      };
      analytics_visitor_breakdown: {
        Row: AnalyticsVisitorBreakdownRow;
        Relationships: [];
      };
      analytics_dev_visitor_breakdown: {
        Row: AnalyticsVisitorBreakdownRow;
        Relationships: [];
      };
      analytics_funnel_summary: {
        Row: AnalyticsFunnelSummaryRow;
        Relationships: [];
      };
      analytics_dev_funnel_summary: {
        Row: AnalyticsFunnelSummaryRow;
        Relationships: [];
      };
      analytics_engagement_daily: {
        Row: AnalyticsEngagementDailyRow;
        Relationships: [];
      };
      analytics_dev_engagement_daily: {
        Row: AnalyticsEngagementDailyRow;
        Relationships: [];
      };
      analytics_retention_cohorts: {
        Row: AnalyticsRetentionCohortRow;
        Relationships: [];
      };
      analytics_dev_retention_cohorts: {
        Row: AnalyticsRetentionCohortRow;
        Relationships: [];
      };
      analytics_install_health: {
        Row: AnalyticsInstallHealthRow;
        Relationships: [];
      };
      analytics_dev_install_health: {
        Row: AnalyticsInstallHealthRow;
        Relationships: [];
      };
      analytics_release_health: {
        Row: AnalyticsReleaseHealthRow;
        Relationships: [];
      };
      analytics_dev_release_health: {
        Row: AnalyticsReleaseHealthRow;
        Relationships: [];
      };
      analytics_revenue_summary: {
        Row: AnalyticsRevenueSummaryRow;
        Relationships: [];
      };
      analytics_dev_revenue_summary: {
        Row: AnalyticsRevenueSummaryRow;
        Relationships: [];
      };
    };
    Functions: {
      claim_entitled_device: {
        Args: {
          p_user_id: string;
          p_device_id: string;
          p_name: string | null;
          p_platform: string | null;
          p_limit: number;
          p_stale_after: string;
        };
        Returns: boolean;
      };
      redeem_comp_code: {
        Args: { p_code_hash: string; p_user_id: string };
        Returns: string;
      };
      /**
       * Returns the person_id every supplied identifier now maps to, merging pre-existing
       * persons where the identifiers bridge them. `p_attribution` fills first-touch
       * columns once and moves last-touch on every call.
       */
      analytics_link: {
        Args: { p_identifiers: string[]; p_attribution?: Json };
        Returns: string;
      };
      /** Takes a JSON array of usage rows; returns the number of rows upserted. */
      analytics_report_usage: {
        Args: { p_rows: Json };
        Returns: number;
      };
      /**
       * Atomically checks + increments the caller's Smart filtering judge usage for a
       * given date against a limit. Returns true (and increments) if allowed, false
       * (no increment) if the cap was already reached.
       */
      smart_filter_check_and_increment_judge_usage: {
        Args: { p_user_id: string; p_date: string; p_limit: number };
        Returns: boolean;
      };
    };
    Enums: {
      subscription_status: SubscriptionRow["status"];
    };
    CompositeTypes: Record<string, never>;
  };
};
