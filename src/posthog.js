import posthog from 'posthog-js';

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST;

if (token && host && navigator.globalPrivacyControl !== true && navigator.doNotTrack !== '1') {
  posthog.init(token, {
    api_host:host,
    defaults:'2026-08-30',
    autocapture:false,
    capture_pageview:false,
    capture_pageleave:false,
    capture_exceptions:false,
    disable_session_recording:true,
    disable_surveys:true,
    person_profiles:'never',
    persistence:'memory',
    save_campaign_params:false,
    property_denylist:['$current_url','$pathname','$referrer','$referring_domain','$host'],
  });
}
