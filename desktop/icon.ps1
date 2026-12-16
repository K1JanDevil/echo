# Vector-style application icon with a separate raster for each shell size.
Add-Type -AssemblyName System.Drawing
$sizes=@(16,24,32,48,64,128,256)
$images=foreach($size in $sizes){
  $bitmap=[Drawing.Bitmap]::new($size,$size)
  $g=[Drawing.Graphics]::FromImage($bitmap)
  $g.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.ScaleTransform($size/128.0,$size/128.0)
  $shape=[Drawing.Drawing2D.GraphicsPath]::new()
  $shape.AddArc(2,2,56,56,180,90)
  $shape.AddArc(70,2,56,56,270,90)
  $shape.AddArc(70,70,56,56,0,90)
  $shape.AddArc(2,70,56,56,90,90)
  $shape.CloseFigure()
  $brush=[Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Rectangle]::new(0,0,128,128),[Drawing.Color]::FromArgb(78,162,255),[Drawing.Color]::FromArgb(47,67,211),65.0)
  $g.FillPath($brush,$shape)
  $pen=[Drawing.Pen]::new([Drawing.Color]::White,10)
  $pen.StartCap=$pen.EndCap=[Drawing.Drawing2D.LineCap]::Round
  $h=@(10,24,38,23,10)
  for($i=0;$i -lt 5;$i++){
    $x=24+20*$i
    $g.DrawLine($pen,$x,64-$h[$i],$x,64+$h[$i])
  }
  $stream=[IO.MemoryStream]::new()
  $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
  [pscustomobject]@{Width=$size%256;Bytes=$stream.ToArray()}
  foreach($item in @($bitmap,$g,$stream,$pen,$shape,$brush)){$item.Dispose()}
}
$writer=[IO.BinaryWriter]::new([IO.File]::Create((Join-Path $PSScriptRoot 'build\Echo.ico')))
try{
  $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$sizes.Count)
  $offset=6+16*$sizes.Count
  foreach($img in $images){
    $writer.Write([byte]$img.Width);$writer.Write([byte]$img.Width)
    $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]32)
    $writer.Write([int]$img.Bytes.Length);$writer.Write([int]$offset)
    $offset+=$img.Bytes.Length
  }
  foreach($img in $images){$writer.Write([byte[]]$img.Bytes)}
}finally{$writer.Dispose()}
