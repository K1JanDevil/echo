param([string]$Version='0.15.0',[string]$FromVersion=$Version)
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
$oldFeed=$env:ECHO_TEST_FEED
$dist=Join-Path $PSScriptRoot 'dist'
function Invoke-EchoMaintenance($Action,$Source,$Expected){
  $request=@{action=$Action;source=$Source;folder=$base;expected=$Expected} | ConvertTo-Json -Compress
  $output=$request | & "$app\node.exe" "$app\desktop\maintenance.mjs"
  if($LASTEXITCODE){throw "Maintenance failed: $Action"}
  return $output
}
try {
  foreach($pass in 1,2){
    $target=$Version
    $package=$setup
    if($pass -eq 1){
      $target=$FromVersion
      $package="$dist\Echo-Setup-$target-x64.exe"
      if((Get-FileHash $package).Hash -ne ((Get-Content "$package.sha256") -split ' ')[0]){throw 'Invalid initial version'}
    }elseif($Version -ne $FromVersion){
      if((Invoke-EchoMaintenance update $dist '') -ne $Version){throw 'Update not found'}
      $package=Invoke-EchoMaintenance update $dist $Version
      if((Get-FileHash $package).Hash -ne (Get-FileHash $setup).Hash){throw 'Incorrect update'}
      Write-Output "PASS: signed update from $FromVersion to $Version"
    }
    Invoke-EchoTestProcess $package "$silent /TASKS=desktopicon /DIR=""$app"" /LOG=""$base\setup-$pass.log"""
    if((Get-ItemProperty $registry).DisplayVersion -ne $target){throw 'Missing uninstall entry'}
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
    $db=if($pass -eq 1){"$base\test.sqlite"}else{"$base\echo.sqlite"}
    & "$app\node.exe" "$PSScriptRoot\test-storage.mjs" $mode $db
    if($LASTEXITCODE){throw 'Installed database test failed'}
    if($pass -eq 1){Invoke-EchoMaintenance import $db ''}
    if($pass -eq 2){$env:ECHO_TEST_FEED=$dist}
    Invoke-EchoTestProcess $exe '--self-test'
    if($pass -eq 2 -and !(Select-String -Path "$app\test.log" -Pattern 'PASS: native updater')){throw 'Native update check failed'}
    if((Get-Content "$app\test.log" -Tail 1) -notmatch '^PASS: WebView2'){throw 'Desktop self-test failed'}
    Write-Output "PASS: install pass $pass, shortcuts, runtime and WebView2 self-test"
  }
} finally {
  $env:ECHO_TEST_FEED=$oldFeed
  if(Test-Path -LiteralPath $uninstall){
    Invoke-EchoTestProcess $uninstall "$silent /LOG=""$base\uninstall.log"""
  }
}
foreach($path in $registry,$menu,$desktopLink,$exe,"$app\node.exe"){
  if(Test-Path -LiteralPath $path){throw "Uninstall left $path"}
}
if((Get-Content $marker) -ne 'preserve'){throw 'Uninstall lost user file'}
& node "$PSScriptRoot\test-storage.mjs" inspect "$base\echo.sqlite"
if($LASTEXITCODE){throw 'Account lost after uninstall'}
Write-Output "PASS: uninstall, shortcut cleanup and user file retention. Logs in $base"
