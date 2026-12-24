import * as migration_20261223_010000_campus_venue_notice from './20261223_010000_campus_venue_notice'
import * as migration_20261221_010000_blinkpay_daily_reconciliation from './20261221_010000_blinkpay_daily_reconciliation'
import * as migration_20261209_020000_giving_fund_gender from './20261209_020000_giving_fund_gender'
import * as migration_20261209_010000_post_apprentice_giving_funds from './20261209_010000_post_apprentice_giving_funds'
import * as migration_20261205_010000_event_gallery from './20261205_010000_event_gallery'
import * as migration_20261127_060000_give_sunday_fund from './20261127_060000_give_sunday_fund';
import * as migration_20261127_023545_guided_course_lessons from './20261127_023545_guided_course_lessons';
import * as migration_20261126_180000_publish_faithful_course from './20261126_180000_publish_faithful_course';
import * as migration_20261126_103725_courses_budget from './20261126_103725_courses_budget';
import * as migration_20261126_103845_courses_groups from './20261126_103845_courses_groups'
import * as migration_20261126_102210_courses_answers from './20261126_102210_courses_answers';
import * as migration_20261126_100822_courses_foundation from './20261126_100822_courses_foundation';
import * as migration_20261127_010000_giving_campaign_allocations from './20261127_010000_giving_campaign_allocations';
import * as migration_20261122_020000_scheduled_blocks from './20261122_020000_scheduled_blocks';
import * as migration_20261122_010000_life_on_purpose_artwork from './20261122_010000_life_on_purpose_artwork';
import * as migration_20261116_010000_generosity_pages from './20261116_010000_generosity_pages';
import * as migration_20261102_010000_giving_financial_controls from './20261102_010000_giving_financial_controls';
import * as migration_20261031_010000_stripe_giving from './20261031_010000_stripe_giving';
import * as migration_20261029_020000_api from './20261029_020000_api';
import * as migration_20261028_010000_reimbursement_payout_and_pastor_account from './20261028_010000_reimbursement_payout_and_pastor_account';
import * as migration_20261021_010000_event_scheduled_occurrences from './20261021_010000_event_scheduled_occurrences';
import * as migration_20261017_030000_simplify_reimbursements from './20261017_030000_simplify_reimbursements';
import * as migration_20261017_010000_reimbursement_directory from './20261017_010000_reimbursement_directory';
import * as migration_20261017_020000_reimbursements from './20261017_020000_reimbursements';
import * as migration_20261010_010000_payload_390_upload_keys from './20261010_010000_payload_390_upload_keys';
import * as migration_20260910_070000_event_website_summary from './20260910_070000_event_website_summary';
import * as migration_20260908_180000_sermon_transcripts_calendar from './20260908_180000_sermon_transcripts_calendar';
import * as migration_20260908_150000_feedback_communications from './20260908_150000_feedback_communications';
import * as migration_20260908_120000_giving_student_minister_funds from './20260908_120000_giving_student_minister_funds';
import * as migration_20260907_120000_sermon_articles from './20260907_120000_sermon_articles';
import * as migration_20260905_120000_sermon_manager from './20260905_120000_sermon_manager';
import * as migration_20261018_010000_card_image_border from './20261018_010000_card_image_border';
import * as migration_20260910_010000_attendance_save_requests from './20260910_010000_attendance_save_requests';
import * as migration_20260330_195149 from './20260330_195149';
import * as migration_20261002_010000_support_profiles from './20261002_010000_support_profiles';
import * as migration_20260330_210020 from './20260330_210020';
import * as migration_20260330_223741 from './20260330_223741';
import * as migration_20260331_190736_add_key_color from './20260331_190736_add_key_color';
import * as migration_20260331_233500_add_banner_overlay from './20260331_233500_add_banner_overlay';
import * as migration_20260405_121839 from './20260405_121839';
import * as migration_20260405_212901_per_video_boundaries from './20260405_212901_per_video_boundaries';
import * as migration_20260407_222651_speaker_per_media from './20260407_222651_speaker_per_media';
import * as migration_20260803_110431_rock_form_embed from './20260803_110431_rock_form_embed';
import * as migration_20260804_rock_connection_signup from './20260804_rock_connection_signup';
import * as migration_20260805_012700_featured_events from './20260805_012700_featured_events';
import * as migration_20260805_185400_upcoming_events_block from './20260805_185400_upcoming_events_block';
import * as migration_20260805_234700_campus_managed_pages from './20260805_234700_campus_managed_pages';
import * as migration_20260806_093700_service_times_block from './20260806_093700_service_times_block';
import * as migration_20260806_103317_exact_campus_map_locations from './20260806_103317_exact_campus_map_locations';
import * as migration_20260806_130100_path_to_five_flexible_content from './20260806_130100_path_to_five_flexible_content';
import * as migration_20260806_auth0_admin_sso from './20260806_auth0_admin_sso';
import * as migration_20260807_service_guide_items from './20260807_service_guide_items';
import * as migration_20260808_members_rock_sync from './20260808_members_rock_sync';
import * as migration_20260811_143500_ev_kids_ages_1_to_12 from './20260811_143500_ev_kids_ages_1_to_12';
import * as migration_20260811_daily_bible_readings from './20260811_daily_bible_readings';
import * as migration_20260811_home_daily_reading_block from './20260811_home_daily_reading_block';
import * as migration_20260812_190000_fix_site_feedback_lock_relation from './20260812_190000_fix_site_feedback_lock_relation';
import * as migration_20260812_daily_bible_readings_api_bible from './20260812_daily_bible_readings_api_bible';
import * as migration_20260812_site_feedback from './20260812_site_feedback';
import * as migration_20260812_zzz_missing_paths from './20260812_zzz_missing_paths';
import * as migration_20260813_033314_add_payload_mcp from './20260813_033314_add_payload_mcp';
import * as migration_20260813_120000_feedback_triage_all_mcp from './20260813_120000_feedback_triage_all_mcp';
import * as migration_20260813_110000_feedback_posthog_replay from './20260813_110000_feedback_posthog_replay';
import * as migration_20260813_230000_feedback_triage_assessment from './20260813_230000_feedback_triage_assessment';
import * as migration_20260813_site_feedback_email_notifications from './20260813_site_feedback_email_notifications';
import * as migration_20260814_leader_resource_shares from './20260814_leader_resource_shares';
import * as migration_20260814_143000_fix_leader_resource_share_lock_relation from './20260814_143000_fix_leader_resource_share_lock_relation';
import * as migration_20260815_170000_giving_pilot from './20260815_170000_giving_pilot';
import * as migration_20260815_210000_giving_drafts from './20260815_210000_giving_drafts';
import * as migration_20260815_230000_giving_checkout_orchestration from './20260815_230000_giving_checkout_orchestration';
import * as migration_20260816_000000_giving_webhook_jobs from './20260816_000000_giving_webhook_jobs';
import * as migration_20260816_010000_giving_administration from './20260816_010000_giving_administration';
import * as migration_20260817_010000_giving_bank_code from './20260817_010000_giving_bank_code';
import * as migration_20260817_020000_giving_bank_acknowledgement from './20260817_020000_giving_bank_acknowledgement';
import * as migration_20260817_085255_connect_group_coaching from './20260817_085255_connect_group_coaching';
import * as migration_20260818_010000_giving_rock_alias_reuse from './20260818_010000_giving_rock_alias_reuse';
import * as migration_20260818_090000_connect_group_comments from './20260818_090000_connect_group_comments';
import * as migration_20260818_234000_profile_card_style from './20260818_234000_profile_card_style';
import * as migration_20260819_010000_connect_group_comments from './20260819_010000_connect_group_comments';
import * as migration_20260819_030000_fix_connect_group_comments_lock_relation from './20260819_030000_fix_connect_group_comments_lock_relation';
import * as migration_20260819_100000_launcher_rock_forms from './20260819_100000_launcher_rock_forms';
import * as migration_20260820_150000_fix_rock_forms_mcp_permissions from './20260820_150000_fix_rock_forms_mcp_permissions';
import * as migration_20260820_180000_giving_apprentice_funds from './20260820_180000_giving_apprentice_funds';
import * as migration_20260821_120000_rock_form_registration_pages from './20260821_120000_rock_form_registration_pages';
import * as migration_20260821_150000_rock_form_connection_opportunities from './20260821_150000_rock_form_connection_opportunities';
import * as migration_20260822_010000_giving_email_deliveries from './20260822_010000_giving_email_deliveries';
import * as migration_20260825_120000_connect_groups_finder from './20260825_120000_connect_groups_finder';
import * as migration_20260903_010000_giving_transaction_fees from './20260903_010000_giving_transaction_fees';
import * as migration_20260903_010000_member_giving_self_service from './20260903_010000_member_giving_self_service';
import * as migration_20260905_060000_feedback_github_issue_links from './20260905_060000_feedback_github_issue_links';

import * as migration_20260910_010000_connect_group_visibility from './20260910_010000_connect_group_visibility';

import * as migration_20261029_010000_reimbursement_campus from './20261029_010000_reimbursement_campus';

export const migrations = [
  {
    up: migration_20260330_195149.up,
    down: migration_20260330_195149.down,
    name: '20260330_195149',
  },
  {
    up: migration_20260330_210020.up,
    down: migration_20260330_210020.down,
    name: '20260330_210020',
  },
  {
    up: migration_20260330_223741.up,
    down: migration_20260330_223741.down,
    name: '20260330_223741',
  },
  {
    up: migration_20260331_190736_add_key_color.up,
    down: migration_20260331_190736_add_key_color.down,
    name: '20260331_190736_add_key_color',
  },
  {
    up: migration_20260331_233500_add_banner_overlay.up,
    down: migration_20260331_233500_add_banner_overlay.down,
    name: '20260331_233500_add_banner_overlay',
  },
  {
    up: migration_20260405_121839.up,
    down: migration_20260405_121839.down,
    name: '20260405_121839',
  },
  {
    up: migration_20260405_212901_per_video_boundaries.up,
    down: migration_20260405_212901_per_video_boundaries.down,
    name: '20260405_212901_per_video_boundaries',
  },
  {
    up: migration_20260407_222651_speaker_per_media.up,
    down: migration_20260407_222651_speaker_per_media.down,
    name: '20260407_222651_speaker_per_media',
  },
  {
    up: migration_20260803_110431_rock_form_embed.up,
    down: migration_20260803_110431_rock_form_embed.down,
    name: '20260803_110431_rock_form_embed',
  },
  {
    up: migration_20260804_rock_connection_signup.up,
    down: migration_20260804_rock_connection_signup.down,
    name: '20260804_rock_connection_signup',
  },
  {
    up: migration_20260805_012700_featured_events.up,
    down: migration_20260805_012700_featured_events.down,
    name: '20260805_012700_featured_events',
  },
  {
    up: migration_20260805_185400_upcoming_events_block.up,
    down: migration_20260805_185400_upcoming_events_block.down,
    name: '20260805_185400_upcoming_events_block',
  },
  {
    up: migration_20260805_234700_campus_managed_pages.up,
    down: migration_20260805_234700_campus_managed_pages.down,
    name: '20260805_234700_campus_managed_pages',
  },
  {
    up: migration_20260806_093700_service_times_block.up,
    down: migration_20260806_093700_service_times_block.down,
    name: '20260806_093700_service_times_block',
  },
  {
    up: migration_20260806_103317_exact_campus_map_locations.up,
    down: migration_20260806_103317_exact_campus_map_locations.down,
    name: '20260806_103317_exact_campus_map_locations',
  },
  {
    up: migration_20260806_130100_path_to_five_flexible_content.up,
    down: migration_20260806_130100_path_to_five_flexible_content.down,
    name: '20260806_130100_path_to_five_flexible_content',
  },
  {
    up: migration_20260806_auth0_admin_sso.up,
    down: migration_20260806_auth0_admin_sso.down,
    name: '20260806_auth0_admin_sso',
  },
  {
    up: migration_20260807_service_guide_items.up,
    down: migration_20260807_service_guide_items.down,
    name: '20260807_service_guide_items',
  },
  {
    up: migration_20260808_members_rock_sync.up,
    down: migration_20260808_members_rock_sync.down,
    name: '20260808_members_rock_sync',
  },
  {
    up: migration_20260811_143500_ev_kids_ages_1_to_12.up,
    down: migration_20260811_143500_ev_kids_ages_1_to_12.down,
    name: '20260811_143500_ev_kids_ages_1_to_12',
  },
  {
    up: migration_20260811_daily_bible_readings.up,
    down: migration_20260811_daily_bible_readings.down,
    name: '20260811_daily_bible_readings',
  },
  {
    up: migration_20260811_home_daily_reading_block.up,
    down: migration_20260811_home_daily_reading_block.down,
    name: '20260811_home_daily_reading_block',
  },
  {
    up: migration_20260812_daily_bible_readings_api_bible.up,
    down: migration_20260812_daily_bible_readings_api_bible.down,
    name: '20260812_daily_bible_readings_api_bible',
  },
  {
    up: migration_20260812_site_feedback.up,
    down: migration_20260812_site_feedback.down,
    name: '20260812_site_feedback',
  },
  {
    up: migration_20260812_190000_fix_site_feedback_lock_relation.up,
    down: migration_20260812_190000_fix_site_feedback_lock_relation.down,
    name: '20260812_190000_fix_site_feedback_lock_relation',
  },
  {
    up: migration_20260812_zzz_missing_paths.up,
    down: migration_20260812_zzz_missing_paths.down,
    name: '20260812_zzz_missing_paths',
  },
  {
    up: migration_20260813_033314_add_payload_mcp.up,
    down: migration_20260813_033314_add_payload_mcp.down,
    name: '20260813_033314_add_payload_mcp',
  },
  {
    up: migration_20260813_110000_feedback_posthog_replay.up,
    down: migration_20260813_110000_feedback_posthog_replay.down,
    name: '20260813_110000_feedback_posthog_replay',
  },
  {
    up: migration_20260813_site_feedback_email_notifications.up,
    down: migration_20260813_site_feedback_email_notifications.down,
    name: '20260813_site_feedback_email_notifications'
  },
  {
    up: migration_20260813_120000_feedback_triage_all_mcp.up,
    down: migration_20260813_120000_feedback_triage_all_mcp.down,
    name: '20260813_120000_feedback_triage_all_mcp',
  },
  {
    up: migration_20260813_230000_feedback_triage_assessment.up,
    down: migration_20260813_230000_feedback_triage_assessment.down,
    name: '20260813_230000_feedback_triage_assessment',
  },
  {
    up: migration_20260814_leader_resource_shares.up,
    down: migration_20260814_leader_resource_shares.down,
    name: '20260814_leader_resource_shares',
  },
  {
    up: migration_20260814_143000_fix_leader_resource_share_lock_relation.up,
    down: migration_20260814_143000_fix_leader_resource_share_lock_relation.down,
    name: '20260814_143000_fix_leader_resource_share_lock_relation',
  },
  {
    up: migration_20260815_170000_giving_pilot.up,
    down: migration_20260815_170000_giving_pilot.down,
    name: '20260815_170000_giving_pilot',
  },
  {
    up: migration_20260815_210000_giving_drafts.up,
    down: migration_20260815_210000_giving_drafts.down,
    name: '20260815_210000_giving_drafts',
  },
  {
    up: migration_20260815_230000_giving_checkout_orchestration.up,
    down: migration_20260815_230000_giving_checkout_orchestration.down,
    name: '20260815_230000_giving_checkout_orchestration',
  },
  {
    up: migration_20260816_000000_giving_webhook_jobs.up,
    down: migration_20260816_000000_giving_webhook_jobs.down,
    name: '20260816_000000_giving_webhook_jobs',
  },
  {
    up: migration_20260816_010000_giving_administration.up,
    down: migration_20260816_010000_giving_administration.down,
    name: '20260816_010000_giving_administration',
  },
  {
    up: migration_20260817_010000_giving_bank_code.up,
    down: migration_20260817_010000_giving_bank_code.down,
    name: '20260817_010000_giving_bank_code',
  },
  {
    up: migration_20260817_020000_giving_bank_acknowledgement.up,
    down: migration_20260817_020000_giving_bank_acknowledgement.down,
    name: '20260817_020000_giving_bank_acknowledgement',
  },
  {
    up: migration_20260817_085255_connect_group_coaching.up,
    down: migration_20260817_085255_connect_group_coaching.down,
    name: '20260817_085255_connect_group_coaching',
  },
  {
    up: migration_20260818_010000_giving_rock_alias_reuse.up,
    down: migration_20260818_010000_giving_rock_alias_reuse.down,
    name: '20260818_010000_giving_rock_alias_reuse',
  },
  {
    up: migration_20260818_090000_connect_group_comments.up,
    down: migration_20260818_090000_connect_group_comments.down,
    name: '20260818_090000_connect_group_comments',
  },
  {
    up: migration_20260818_234000_profile_card_style.up,
    down: migration_20260818_234000_profile_card_style.down,
    name: '20260818_234000_profile_card_style',
  },
  {
    up: migration_20260819_010000_connect_group_comments.up,
    down: migration_20260819_010000_connect_group_comments.down,
    name: '20260819_010000_connect_group_comments',
  },
  {
    up: migration_20260819_030000_fix_connect_group_comments_lock_relation.up,
    down: migration_20260819_030000_fix_connect_group_comments_lock_relation.down,
    name: '20260819_030000_fix_connect_group_comments_lock_relation',
  },
  {
    up: migration_20260819_100000_launcher_rock_forms.up,
    down: migration_20260819_100000_launcher_rock_forms.down,
    name: '20260819_100000_launcher_rock_forms',
  },
  {
    up: migration_20260820_150000_fix_rock_forms_mcp_permissions.up,
    down: migration_20260820_150000_fix_rock_forms_mcp_permissions.down,
    name: '20260820_150000_fix_rock_forms_mcp_permissions',
  },
  {
    up: migration_20260820_180000_giving_apprentice_funds.up,
    down: migration_20260820_180000_giving_apprentice_funds.down,
    name: '20260820_180000_giving_apprentice_funds',
  },
  {
    up: migration_20260821_120000_rock_form_registration_pages.up,
    down: migration_20260821_120000_rock_form_registration_pages.down,
    name: '20260821_120000_rock_form_registration_pages',
  },
  {
    up: migration_20260821_150000_rock_form_connection_opportunities.up,
    down: migration_20260821_150000_rock_form_connection_opportunities.down,
    name: '20260821_150000_rock_form_connection_opportunities',
  },
  {
    up: migration_20260822_010000_giving_email_deliveries.up,
    down: migration_20260822_010000_giving_email_deliveries.down,
    name: '20260822_010000_giving_email_deliveries',
  },
  {
    up: migration_20260825_120000_connect_groups_finder.up,
    down: migration_20260825_120000_connect_groups_finder.down,
    name: '20260825_120000_connect_groups_finder',
  },
  {
    up: migration_20260903_010000_giving_transaction_fees.up,
    down: migration_20260903_010000_giving_transaction_fees.down,
    name: '20260903_010000_giving_transaction_fees',
  },
  {
    up: migration_20260903_010000_member_giving_self_service.up,
    down: migration_20260903_010000_member_giving_self_service.down,
    name: '20260903_010000_member_giving_self_service',
  },
  {
    up: migration_20260905_060000_feedback_github_issue_links.up,
    down: migration_20260905_060000_feedback_github_issue_links.down,
    name: '20260905_060000_feedback_github_issue_links',
  },
  { up: migration_20260905_120000_sermon_manager.up, down: migration_20260905_120000_sermon_manager.down, name: '20260905_120000_sermon_manager' },
  { up: migration_20260907_120000_sermon_articles.up, down: migration_20260907_120000_sermon_articles.down, name: '20260907_120000_sermon_articles' },
  {
    up: migration_20260908_120000_giving_student_minister_funds.up,
    down: migration_20260908_120000_giving_student_minister_funds.down,
    name: '20260908_120000_giving_student_minister_funds',
  },
  {
    up: migration_20260908_150000_feedback_communications.up,
    down: migration_20260908_150000_feedback_communications.down,
    name: '20260908_150000_feedback_communications',
  },
  { up: migration_20260908_180000_sermon_transcripts_calendar.up, down: migration_20260908_180000_sermon_transcripts_calendar.down, name: '20260908_180000_sermon_transcripts_calendar' },
  {
    up: migration_20260910_010000_connect_group_visibility.up,
    down: migration_20260910_010000_connect_group_visibility.down,
    name: '20260910_010000_connect_group_visibility',
  },
  { up: migration_20260910_070000_event_website_summary.up, down: migration_20260910_070000_event_website_summary.down, name: '20260910_070000_event_website_summary' },
  { up: migration_20260910_010000_attendance_save_requests.up, down: migration_20260910_010000_attendance_save_requests.down, name: '20260910_010000_attendance_save_requests' },
  { up: migration_20261002_010000_support_profiles.up, down: migration_20261002_010000_support_profiles.down, name: '20261002_010000_support_profiles' },
  { up: migration_20261010_010000_payload_390_upload_keys.up, down: migration_20261010_010000_payload_390_upload_keys.down, name: '20261010_010000_payload_390_upload_keys' },
  { up: migration_20261017_010000_reimbursement_directory.up, down: migration_20261017_010000_reimbursement_directory.down, name: '20261017_010000_reimbursement_directory' },
  { up: migration_20261017_020000_reimbursements.up, down: migration_20261017_020000_reimbursements.down, name: '20261017_020000_reimbursements' },
  { up: migration_20261017_030000_simplify_reimbursements.up, down: migration_20261017_030000_simplify_reimbursements.down, name: '20261017_030000_simplify_reimbursements' },
  { up: migration_20261018_010000_card_image_border.up, down: migration_20261018_010000_card_image_border.down, name: '20261018_010000_card_image_border' },
  { up: migration_20261021_010000_event_scheduled_occurrences.up, down: migration_20261021_010000_event_scheduled_occurrences.down, name: '20261021_010000_event_scheduled_occurrences' },
  { up: migration_20261028_010000_reimbursement_payout_and_pastor_account.up, down: migration_20261028_010000_reimbursement_payout_and_pastor_account.down, name: '20261028_010000_reimbursement_payout_and_pastor_account' },
  { up: migration_20261029_010000_reimbursement_campus.up, down: migration_20261029_010000_reimbursement_campus.down, name: '20261029_010000_reimbursement_campus' },
  { up: migration_20261029_020000_api.up, down: migration_20261029_020000_api.down, name: '20261029_020000_api' },
  { up: migration_20261031_010000_stripe_giving.up, down: migration_20261031_010000_stripe_giving.down, name: '20261031_010000_stripe_giving' },
  { up: migration_20261102_010000_giving_financial_controls.up, down: migration_20261102_010000_giving_financial_controls.down, name: '20261102_010000_giving_financial_controls' },
  { up: migration_20261116_010000_generosity_pages.up, down: migration_20261116_010000_generosity_pages.down, name: '20261116_010000_generosity_pages' },
  { up: migration_20261122_010000_life_on_purpose_artwork.up, down: migration_20261122_010000_life_on_purpose_artwork.down, name: '20261122_010000_life_on_purpose_artwork' },
  { up: migration_20261122_020000_scheduled_blocks.up, down: migration_20261122_020000_scheduled_blocks.down, name: '20261122_020000_scheduled_blocks' },
  { up: migration_20261126_100822_courses_foundation.up, down: migration_20261126_100822_courses_foundation.down, name: '20261126_100822_courses_foundation' },
  { up: migration_20261126_102210_courses_answers.up, down: migration_20261126_102210_courses_answers.down, name: '20261126_102210_courses_answers' },
  { up: migration_20261126_103725_courses_budget.up, down: migration_20261126_103725_courses_budget.down, name: '20261126_103725_courses_budget' },
  { up: migration_20261126_103845_courses_groups.up, down: migration_20261126_103845_courses_groups.down, name: '20261126_103845_courses_groups' },
  { up: migration_20261126_180000_publish_faithful_course.up, down: migration_20261126_180000_publish_faithful_course.down, name: '20261126_180000_publish_faithful_course' },
  { up: migration_20261127_023545_guided_course_lessons.up, down: migration_20261127_023545_guided_course_lessons.down, name: '20261127_023545_guided_course_lessons' },
  { up: migration_20261127_010000_giving_campaign_allocations.up, down: migration_20261127_010000_giving_campaign_allocations.down, name: '20261127_010000_giving_campaign_allocations' },
  { up: migration_20261127_060000_give_sunday_fund.up, down: migration_20261127_060000_give_sunday_fund.down, name: '20261127_060000_give_sunday_fund' },
  { up: migration_20261205_010000_event_gallery.up, down: migration_20261205_010000_event_gallery.down, name: '20261205_010000_event_gallery' },
  { up: migration_20261209_010000_post_apprentice_giving_funds.up, down: migration_20261209_010000_post_apprentice_giving_funds.down, name: '20261209_010000_post_apprentice_giving_funds' },
  { up: migration_20261209_020000_giving_fund_gender.up, down: migration_20261209_020000_giving_fund_gender.down, name: '20261209_020000_giving_fund_gender' },
  { up: migration_20261221_010000_blinkpay_daily_reconciliation.up, down: migration_20261221_010000_blinkpay_daily_reconciliation.down, name: '20261221_010000_blinkpay_daily_reconciliation' },
  { up: migration_20261223_010000_campus_venue_notice.up, down: migration_20261223_010000_campus_venue_notice.down, name: '20261223_010000_campus_venue_notice' },
];
