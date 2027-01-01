$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$testDir = Join-Path $PSScriptRoot '..\cli\tests'
New-Item -ItemType Directory -Path $testDir -Force | Out-Null
$output = Join-Path $testDir 'english.wav'
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
        16000,
        [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
        [System.Speech.AudioFormat.AudioChannel]::Mono
    )
    $synth.SetOutputToWaveFile($output, $format)
    $synth.Speak('Hello. This is a test of offline speech recognition using Tiny A S R.')
} finally {
    $synth.Dispose()
}
Write-Host "Generated $output"
