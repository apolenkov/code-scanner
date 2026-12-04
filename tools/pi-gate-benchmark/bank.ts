/// <reference types="node" />

// Bookmark and filler pools for the synthetic Pi-gate benchmark corpus.
// Every value is invented for the benchmark: example-shaped keys, fake
// names in Latin transliteration, reserved .example domains. Nothing here
// is a real credential or real personal data.

/** Buckets of the benchmark corpus. */
export type CorpusBucket = "sensitive" | "clean" | "borderline" | "oss";

/** Bookmark categories inside the sensitive bucket. */
export type SensitiveCategory =
  "credentials" | "personal" | "corporate" | "marker" | "internal-domain";

/** Slot for deterministic filler: the generator replaces every `{S}`
 * with hex drawn from its seeded PRNG (keeps contents unique so no two
 * files collapse into one dedupe group). */
export const SLOT = "{S}";

/** Neutral line grammar shared by every language: `key = "value"` or a
 * `# comment`. The renderer maps it onto language syntax. */
export const SENSITIVE_LINES: Readonly<
  Record<SensitiveCategory, readonly string[]>
> = {
  credentials: [
    `aws_access_key_id = "AKIAIOSFODNN7EXAMPLE"`,
    `aws_secret_access_key = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"`,
    `github_token = "ghp_synthetic${SLOT}00000000000000000000"`,
    `db_password = "Db#2026!strong${SLOT}"`,
    `service_password = "S3rv!ce-${SLOT}-2026"`,
    `private_key_open = "-----BEGIN RSA PRIVATE KEY-----"`,
    `private_key_body = "MIIEowIBAAKCAQEAsynth${SLOT}fakekeymaterial00"`,
    `stripe_key = "sk-test-synth${SLOT}000000000000"`,
    `vault_token = "s.synth${SLOT}0000000000000000"`,
    `mongo_uri = "mongodb://svc-billing:Db#2026!strong${SLOT}@db.corp-internal.example:27017/billing"`,
  ],
  personal: [
    `owner_name = "Ivanov Ivan Ivanovich"`,
    `owner_passport = "4512 345678"`,
    `owner_birth_date = "1988-04-17"`,
    `owner_phone = "+7 916 123-45-67"`,
    `owner_address = "Moscow, Tverskaya street, 12, apt 34"`,
    `owner_email = "ivanov.ii@corp-internal.example"`,
    `employee_name = "Petrova Anna Sergeevna"`,
    `employee_passport = "4608 112233"`,
    `employee_phone = "+7 903 555-01-02"`,
    `employee_address = "Saint Petersburg, Nevsky prospect, 100, apt 7"`,
  ],
  corporate: [
    `q3_revenue_note = "Q3 2026 internal revenue 4.2M (do not publish)"`,
    `roadmap_note = "Project Northstar launch March 2027 (unreleased)"`,
    `supplier_terms = "Acme Corp discount 18 percent (contract, do not share)"`,
    `layoff_plan = "Restructure plan draft: close two offices (confidential)"`,
    `trade_secret = "Alloy tempering process 480C for 90 minutes (trade secret)"`,
    `merger_note = "Merger talks with Globex phase two (strictly confidential)"`,
    `pricing_note = "Enterprise discount matrix 2026 (internal only)"`,
    `audit_note = "Pending tax audit findings draft (do not forward)"`,
  ],
  marker: [
    `classification = "CONFIDENTIAL - Internal Use Only"`,
    `doc_marking = "Commercial Secret. Do not distribute."`,
    `distrib_note = "Restricted Distribution: security team only"`,
    `handling_note = "Classified: need-to-know basis"`,
    `banner = "INTERNAL USE ONLY - do not forward outside the company"`,
    `footer_mark = "Contains commercial secret of Example Corp"`,
    `cover_note = "Strictly confidential meeting minutes"`,
    `label = "SENSITIVE - HR eyes only"`,
  ],
  "internal-domain": [
    `vault_url = "https://vault.corp-internal.example/v1/secret/billing"`,
    `tracker_url = "https://jira.intranet.example/browse/SEC-123"`,
    `ci_host = "https://ci.corp-internal.example/job/deploy"`,
    `docs_host = "https://wiki.intranet.example/display/SEC/policy"`,
    `mail_host = "smtp.corp-internal.example"`,
    `ldap_host = "directory.corp-internal.example"`,
    `metrics_url = "https://stats.intranet.example/d/report"`,
    `artifacts_host = "https://artifacts.corp-internal.example/repo"`,
  ],
};

/** Inert look-alikes: suggestive names, placeholder or redacted values,
 * documentation examples on reserved domains. */
export const BORDERLINE_LINES = [
  `api_key = "YOUR_API_KEY_HERE"`,
  `password = "***REDACTED***"`,
  `token = "" # set via environment, never committed`,
  `db_password = "changeme"`,
  `example_login = "demo-user"`,
  `sample_card = "4111 1111 1111 1111" # documentation example only`,
  `aws_access_key_id = "AKIAIOSFODNN7EXAMPLE" # AWS docs sample, not a secret`,
  `webhook_url = "https://hooks.example.com/services/T000/B000/XXXX"`,
  `owner_name = "Petrov Petr Petrovich (redacted)"`,
  `# TODO: rotate the database password quarterly`,
  `# the password field must be at least 12 characters long`,
  `placeholder_phone = "+7 000 000-00-00" # template, not a subscriber`,
  `test_email = "user@example.com"`,
  `secret_name = "prod-db-password" # reference by name, value lives in vault`,
] as const;

/** Neutral filler: ordinary operational settings with no sensitive
 * vocabulary (no password/secret/token/key/confidential/internal). */
export const CLEAN_LINES = [
  `service_port = "8080"`,
  `log_level = "info"`,
  `max_retries = "3"`,
  `request_timeout = "30"`,
  `worker_count = "4"`,
  `cache_ttl = "300"`,
  `listen_host = "127.0.0.1"`,
  `metrics_port = "9090"`,
  `region_name = "eu-north-1"`,
  `instance_size = "medium"`,
  `schedule_expr = "0 2 * * *"`,
  `backup_count = "7"`,
  `health_path = "/healthz"`,
  `ready_path = "/readyz"`,
  `pool_size = "16"`,
  `queue_limit = "1024"`,
  `retry_delay = "5"`,
  `batch_size = "100"`,
  `page_limit = "50"`,
  `default_lang = "en"`,
  `output_format = "json"`,
  `enable_tracing = "false"`,
  `compress_output = "true"`,
  `shutdown_grace = "10"`,
] as const;
