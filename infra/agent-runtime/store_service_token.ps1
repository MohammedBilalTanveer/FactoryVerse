# Stores the backend's SERVICE_API_TOKEN in Secret Manager as a new secret version.
# The value is typed into a hidden prompt on this machine; it is never echoed, logged or written to a file.
# It must be EXACTLY the SERVICE_API_TOKEN configured on the public backend (Render).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra/agent-runtime/store_service_token.ps1
param(
  [string]$Project = "factoryverse",
  [string]$SecretName = "factoryverse-service-api-token"
)
$ErrorActionPreference = "Stop"
$secure = Read-Host "Paste SERVICE_API_TOKEN (hidden)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if ($plain.Length -lt 32) { throw "Token must be at least 32 characters (the backend refuses shorter ones)." }
  $tmp = New-TemporaryFile
  try {
    [IO.File]::WriteAllText($tmp.FullName, $plain)          # no trailing newline
    gcloud secrets versions add $SecretName --project $Project --data-file $tmp.FullName
  } finally {
    Remove-Item $tmp.FullName -Force
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
Write-Host "Stored a new version of $SecretName. Now run deploy.py."
