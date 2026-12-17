param([ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version='0.10.0')
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
  New-Item -ItemType Directory -Force build,dist | Out-Null
  function Get-VerifiedAsset($Path,$Url,$Hash){
    if(!(Test-Path -LiteralPath $Path)){
      Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Path
    }
    if((Get-FileHash -LiteralPath $Path).Hash -ne $Hash){throw "Checksum mismatch: $Path"}
  }
  Get-VerifiedAsset build/inno.zip 'https://api.nuget.org/v3-flatcontainer/tools.innosetup/6.7.3/tools.innosetup.6.7.3.nupkg' 'F780898E402FF80612CC8D9FCB8C6E02932BD1CB4C900FFDAA31F9341CFB49F4'
  if(!(Test-Path build/inno/tools/ISCC.exe)){Expand-Archive build/inno.zip build/inno -Force}
  Get-VerifiedAsset build/ChineseSimplified.isl 'https://raw.githubusercontent.com/kira-96/Inno-Setup-Chinese-Simplified-Translation/master/ChineseSimplified.isl' 'BF0751FA176569C6FAA2F6E17ED2734617BEF325D5CC06EAE030FDD0258EE778'
  Get-VerifiedAsset build/node-LICENSE.txt 'https://raw.githubusercontent.com/nodejs/node/v24.22.3/LICENSE' '5888DBB9A1D2B18F2C3E6C5F6AF1B39DE658372B402A0577B002777F14C62ACE'
  $nodeHash='86FC4785327DB5F5C7558DC6156C543B433C313E813A222E088086222AB4AFA6'
  $local=Get-Command node.exe -ErrorAction SilentlyContinue
  if($local -and (Get-FileHash $local.Source).Hash -eq $nodeHash){Copy-Item $local.Source build/node.exe -Force}
  Get-VerifiedAsset build/node.exe 'https://nodejs.org/dist/v24.22.3/win-x64/node.exe' $nodeHash
  & .\build\node.exe release.mjs prepare $Version
  if($LASTEXITCODE){throw 'Check release signing key'}
  & .\build.ps1 -Packaged
  $scripts=[regex]::Matches((Get-Content ../index.html -Raw -Encoding UTF8),'src="/js/([a-z-]+\.js)"')
  if(!$scripts.Count){throw 'No UI scripts found'}
  $scripts | ForEach-Object {'Source: "..\js\'+$_.Groups[1].Value+'"; DestDir: "{app}\js"; Flags: ignoreversion'} | Set-Content build/scripts.iss -Encoding ascii
  & .\build\inno\tools\ISCC.exe /Qp "/DMyVersion=$Version" .\installer.iss
  if($LASTEXITCODE){throw 'Installer compilation failed'}
  $file="Echo-Setup-$Version-x64.exe"
  $hash=(Get-FileHash "dist/$file").Hash
  "$hash  $file" | Set-Content "dist/$file.sha256" -Encoding ascii
  & .\build\node.exe release.mjs sign $Version
  if($LASTEXITCODE){throw 'Manifest signing failed'}
  Get-Item "dist/$file" | Select-Object FullName,Length
} finally {Pop-Location}
