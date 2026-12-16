param([string]$Version='0.1.0')
$ErrorActionPreference='Stop'
$setup=(Resolve-Path "$PSScriptRoot/dist/Echo-Setup-$Version-x64.exe").Path
if((Get-FileHash $setup).Hash -ne ((Get-Content "$setup.sha256") -split ' ')[0]){throw 'Unexpected setup hash'}
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\EchoSpeakingDesktop_is1'
$menu=Join-Path ([Environment]::GetFolderPath('Programs')) 'Echo.lnk'
$desktopLink=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Echo.lnk'
foreach($path in $registry,$menu,$desktopLink){
  if(Test-Path -LiteralPath $path){throw "Existing installation or shortcut, test cancelled: $path"}
}
$base=Join-Path $PSScriptRoot ('build\installer-test-'+[guid]::NewGuid())
$app=Join-Path $base 'Echo Test'
$exe=Join-Path $app 'Echo.exe'
$uninstall=Join-Path $app 'unins000.exe'
$marker=Join-Path $app 'user-test.txt'
New-Item -ItemType Directory -Path $base | Out-Null
function Invoke-EchoTestProcess($File,$Options){
  $process=Start-Process -FilePath $File -ArgumentList $Options -PassThru -WindowStyle Hidden -Wait
  if($process.ExitCode -ne 0){throw "$File failed with exit code $($process.ExitCode), logs in $base"}
}
$silent='/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
try {
  foreach($pass in 1,2){
    Invoke-EchoTestProcess $setup "$silent /TASKS=desktopicon /DIR=""$app"" /LOG=""$base\setup-$pass.log"""
    if((Get-ItemProperty $registry).DisplayVersion -ne $Version){throw 'Missing uninstall entry'}
    $shell=New-Object -ComObject WScript.Shell
    foreach($link in $menu,$desktopLink){
      if($shell.CreateShortcut($link).TargetPath -ne $exe){throw "Incorrect shortcut $link"}
    }
    $private=Get-ChildItem $app -File -Recurse -Force | Where-Object {$_.Name -match '(\.sqlite|\.pem$|\.key$|^\.env|^node-path\.txt$)'}
    if($private){throw 'Package contains development data'}
    if($pass -eq 1){
      Set-Content -LiteralPath $marker -Value 'preserve'
      if((Get-FileHash "$app\node.exe").Hash -ne (Get-FileHash "$PSScriptRoot\build\node.exe").Hash){throw 'Incorrect runtime'}
    }elseif((Get-Content $marker) -ne 'preserve'){throw 'Reinstall lost user file'}
    $mode=if($pass -eq 1){'create'}else{'login'}
    & "$app\node.exe" "$PSScriptRoot\test-storage.mjs" $mode "$base\test.sqlite"
    if($LASTEXITCODE){throw 'Installed database test failed'}
    Invoke-EchoTestProcess $exe '--self-test'
    if((Get-Content "$app\test.log" -Tail 1) -notmatch '^PASS: WebView2'){throw 'Desktop self-test failed'}
    Write-Output "PASS: install pass $pass, shortcuts, runtime and WebView2 self-test"
  }
} finally {
  if(Test-Path -LiteralPath $uninstall){
    Invoke-EchoTestProcess $uninstall "$silent /LOG=""$base\uninstall.log"""
  }
}
foreach($path in $registry,$menu,$desktopLink,$exe,"$app\node.exe"){
  if(Test-Path -LiteralPath $path){throw "Uninstall left $path"}
}
if((Get-Content $marker) -ne 'preserve'){throw 'Uninstall lost user file'}
& node "$PSScriptRoot\test-storage.mjs" inspect "$base\test.sqlite"
if($LASTEXITCODE){throw 'Account lost after uninstall'}
Write-Output "PASS: uninstall, shortcut cleanup and user file retention. Logs in $base"
