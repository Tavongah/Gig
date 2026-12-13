$ErrorActionPreference = "Continue"
$out = Join-Path $env:TEMP "duts-j13\suite-results.jsonl"
New-Item -ItemType Directory -Force -Path (Split-Path $out) | Out-Null
if (Test-Path $out) { Remove-Item $out }

$suites = @(
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-i8-isolation.ts"; name = "i8-isolation" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-auth-security.ts"; name = "auth-security" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-courier-approval-i4.ts"; name = "i4-courier-approval" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-whatsapp-checkout-isolation.ts"; name = "whatsapp-checkout-isolation" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-i8-integration.ts"; name = "i8-integration" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-i8-cross-instance.ts"; name = "i8-cross-instance" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-legacy-client-access-i5.ts"; name = "i5-legacy-client" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-courier-apply-i6.ts"; name = "i6-courier-apply" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-courier-center-i7.ts"; name = "i7-courier-center" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-j1-delivery-recovery.ts"; name = "j1-delivery-recovery" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-j1-recovery-auth.ts"; name = "j1-recovery-auth" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-account-capabilities.ts"; name = "account-capabilities" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-a.ts"; name = "bigie-a" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-b.ts"; name = "bigie-b" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-c.ts"; name = "bigie-c" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-d.ts"; name = "bigie-d" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-e2-privacy.ts"; name = "bigie-e2-privacy" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-e2-security.ts"; name = "bigie-e2-security" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-e2-support.ts"; name = "bigie-e2-support" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-f.ts"; name = "bigie-f" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-bigie-stage-g.ts"; name = "bigie-g" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-cart-claim-idempotency.ts"; name = "cart-claim-idempotency" },
  @{ cwd = "apps/api"; cmd = "npx tsx scripts/test-whatsapp-regression-suite.ts"; name = "whatsapp-regression" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-api-host-guard.ts"; name = "api-host-guard" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-guest-cart-auth-ui.ts"; name = "guest-cart-auth-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-courier-center-ui.ts"; name = "courier-center-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-account-dashboard-ui.ts"; name = "account-dashboard-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-bigie-stage-a-ui.ts"; name = "bigie-a-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-bigie-stage-c-ui.ts"; name = "bigie-c-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-bigie-stage-d-ui.ts"; name = "bigie-d-ui" },
  @{ cwd = "apps/mobile"; cmd = "npx tsx scripts/test-bigie-stage-e2-privacy-ui.ts"; name = "bigie-e2-privacy-ui" },
  @{ cwd = "apps/admin"; cmd = "npx tsx scripts/test-j1-admin-ui.ts"; name = "j1-admin-ui" }
)

$root = "C:\Users\esbdu\OneDrive\Desktop\gig\Gig"
foreach ($s in $suites) {
  $dir = Join-Path $root $s.cwd
  Write-Output ("RUN " + $s.name)
  Push-Location $dir
  cmd /c $s.cmd
  $code = $LASTEXITCODE
  Pop-Location
  $verdict = if ($code -eq 0) { "PASS" } else { "FAIL" }
  $line = (@{ name = $s.name; cmd = $s.cmd; cwd = $s.cwd; exit = $code; verdict = $verdict } | ConvertTo-Json -Compress)
  Add-Content -Path $out -Value $line
  Write-Output ("DONE " + $s.name + " exit=" + $code + " " + $verdict)
}
Write-Output ("RESULTS " + $out)
