# Draws the installable-app icons: the indigo sound-wave mark from the page favicon.
# Run from any folder; writes PNGs next to this script.
Add-Type -AssemblyName System.Drawing
$bars=@(@(5,10,14),@(8.5,7,17),@(12,4,20),@(15.5,8,16),@(19,10,14))
function Write-Icon($file,$size,[bool]$fullBleed,[double]$markScale){
  $bitmap=[Drawing.Bitmap]::new($size,$size)
  $g=[Drawing.Graphics]::FromImage($bitmap)
  $g.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([Drawing.Color]::Transparent)
  $g.ScaleTransform($size/24.0,$size/24.0)
  $fill=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(91,85,230))
  if($fullBleed){$g.FillRectangle($fill,0,0,24,24)}
  else{
    $r=5;$shape=[Drawing.Drawing2D.GraphicsPath]::new()
    $shape.AddArc(0,0,2*$r,2*$r,180,90);$shape.AddArc(24-2*$r,0,2*$r,2*$r,270,90)
    $shape.AddArc(24-2*$r,24-2*$r,2*$r,2*$r,0,90);$shape.AddArc(0,24-2*$r,2*$r,2*$r,90,90)
    $shape.CloseFigure();$g.FillPath($fill,$shape);$shape.Dispose()
  }
  # Shrink the mark around the centre so it stays inside the platform's safe zone
  $g.TranslateTransform(12,12);$g.ScaleTransform($markScale,$markScale);$g.TranslateTransform(-12,-12)
  $pen=[Drawing.Pen]::new([Drawing.Color]::White,2)
  $pen.StartCap=$pen.EndCap=[Drawing.Drawing2D.LineCap]::Round
  foreach($b in $bars){$g.DrawLine($pen,[single]$b[0],[single]$b[1],[single]$b[0],[single]$b[2])}
  $bitmap.Save((Join-Path $PSScriptRoot $file),[Drawing.Imaging.ImageFormat]::Png)
  foreach($item in @($pen,$fill,$g,$bitmap)){$item.Dispose()}
}
Write-Icon 'icon-192.png' 192 $false 1.0
Write-Icon 'icon-512.png' 512 $false 1.0
Write-Icon 'icon-maskable-512.png' 512 $true 0.8
Write-Icon 'apple-touch-icon.png' 180 $true 0.85
