# One-time, re-runnable Google Cloud setup for the FactoryVerse Agent Runtime deployment.
# Creates: a dedicated least-privilege runtime service account, an (empty) Secret Manager secret for
# SERVICE_API_TOKEN, and the IAM bindings. Never handles the token value (see store_service_token.ps1).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra/agent-runtime/setup_gcloud.ps1
param(
  [string]$Project = "factoryverse",
  [string]$SecretLocation = "asia-south1",
  [string]$ServiceAccountName = "factoryverse-agent-runtime",
  [string]$SecretName = "factoryverse-service-api-token"
)
$ErrorActionPreference = "Stop"

# gcloud writes "not found" to stderr; probe quietly without tripping $ErrorActionPreference.
function Test-Gcloud {
  $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  & gcloud @args *> $null
  $ok = ($LASTEXITCODE -eq 0)
  $ErrorActionPreference = $old
  return $ok
}

$sa = "$ServiceAccountName@$Project.iam.gserviceaccount.com"
$projectNumber = (gcloud projects describe $Project --format="value(projectNumber)").Trim()

Write-Host "== service account $sa"
if (-not (Test-Gcloud iam service-accounts describe $sa --project $Project)) {
  gcloud iam service-accounts create $ServiceAccountName --project $Project `
    --display-name "FactoryVerse Agent Runtime" `
    --description "Runtime identity of the deployed Factory Operations Agent (model calls + logs only)"
}
# Least privilege: call Gemini on Vertex, write logs. Nothing else (no storage, no project-wide secrets).
foreach ($role in @("roles/aiplatform.user", "roles/logging.logWriter")) {
  gcloud projects add-iam-policy-binding $Project --member "serviceAccount:$sa" --role $role --condition=None --quiet | Out-Null
  Write-Host "   granted $role"
}

Write-Host "== secret $SecretName (container only; no value is created here)"
if (-not (Test-Gcloud secrets describe $SecretName --project $Project)) {
  gcloud secrets create $SecretName --project $Project --replication-policy user-managed --locations $SecretLocation
}

Write-Host "== secret access (only this secret)"
Test-Gcloud beta services identity create --service aiplatform.googleapis.com --project $Project | Out-Null
$members = @(
  "service-$projectNumber@gcp-sa-aiplatform.iam.gserviceaccount.com",      # Vertex AI Service Agent
  "service-$projectNumber@gcp-sa-aiplatform-re.iam.gserviceaccount.com",   # Reasoning Engine Service Agent (exists after the first deploy)
  $sa
)
foreach ($m in $members) {
  if (Test-Gcloud secrets add-iam-policy-binding $SecretName --project $Project --member "serviceAccount:$m" --role roles/secretmanager.secretAccessor --quiet) {
    Write-Host "   secretAccessor -> $m"
  } else {
    Write-Host "   (skipped, not present yet) $m"
  }
}

Write-Host "`nDone. Next: infra/agent-runtime/store_service_token.ps1 (stores the token), then deploy.py."
