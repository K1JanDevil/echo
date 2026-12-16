param([switch]$Packaged)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$build=Join-Path $PSScriptRoot 'build'
$out=if($Packaged){Join-Path $build 'app'}else{Join-Path $PSScriptRoot 'Echo'}
$defines=if($Packaged){'/define:PACKAGED'}else{'/define:DEVELOPMENT'}
New-Item -ItemType Directory -Force -Path $build,$out | Out-Null
$zip=Join-Path $build sdk.zip
if(!(Test-Path $zip)){
  Invoke-WebRequest -UseBasicParsing -Uri 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3179.45/microsoft.web.webview2.1.0.3179.45.nupkg' -OutFile $zip
}
if((Get-FileHash $zip).Hash -ne '70BD381C5D67F97A6A80294001CDE125AB5B24B6D36098AD901D8E15EFD752D0'){throw 'SDK checksum failed'}
$sdk=Join-Path $build sdk
if(!(Test-Path $sdk)){Expand-Archive $zip $sdk}
$core="$out\Microsoft.Web.WebView2.Core.dll"
$forms="$out\Microsoft.Web.WebView2.WinForms.dll"
Copy-Item "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll","$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll","$sdk\runtimes\win-x64\native\WebView2Loader.dll","$sdk\LICENSE.txt","$sdk\NOTICE.txt" -Destination $out
if(!$Packaged){(Get-Command node.exe).Source | Set-Content "$out\node-path.txt" -Encoding utf8}
& .\icon.ps1
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" $defines /nologo /codepage:65001 /target:winexe /win32icon:build\Echo.ico /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/r:$core" "/r:$forms" "/out:$out\Echo.exe" Echo.cs Maintenance.cs
if($LASTEXITCODE){throw 'Compilation failed'}

