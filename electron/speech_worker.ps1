param(
    [string]$PhrasesFile = ""
)

$ErrorActionPreference = "Stop"

try {
    Add-Type -AssemblyName System.Speech

    $recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
    if ($recognizers.Count -eq 0) {
        Write-Output '{"type":"error","message":"No Windows offline Speech Recognizer found. Enable it in Windows Settings > Time & language > Speech."}'
        [Console]::Out.Flush()
        exit 1
    }

    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($recognizers[0].Culture)

    # Load script-specific phrases grammar if provided (dramatically improves offline accuracy!)
    if ($PhrasesFile -and (Test-Path $PhrasesFile)) {
        try {
            $rawLines = Get-Content -Path $PhrasesFile -Encoding UTF8 | Where-Object { $_.Trim().Length -gt 0 }
            $choices = New-Object System.Speech.Recognition.Choices
            $added = 0
            foreach ($line in $rawLines) {
                $clean = ($line -replace '[^a-zA-Z0-9\s'']', ' ').Trim()
                if ($clean.Length -ge 2) {
                    $choices.Add($clean)
                    $added++
                }
            }
            if ($added -gt 0) {
                $gb = New-Object System.Speech.Recognition.GrammarBuilder
                $gb.Culture = $recognizers[0].Culture
                $gb.Append($choices)
                $scriptGrammar = New-Object System.Speech.Recognition.Grammar($gb)
                $scriptGrammar.Name = "ScriptPhrases"
                $engine.LoadGrammar($scriptGrammar)
            }
        } catch {
            # Continue with dictation grammar if phrase grammar fails
        }
    }

    # Always also load general offline DictationGrammar so natural paraphrasing is still heard
    $dictation = New-Object System.Speech.Recognition.DictationGrammar
    $dictation.Name = "Dictation"
    $engine.LoadGrammar($dictation)

    $engine.SetInputToDefaultAudioDevice()

    $onHyp = Register-ObjectEvent -InputObject $engine -EventName SpeechHypothesized -Action {
        $txt = $EventArgs.Result.Text
        if ($txt) {
            $json = (@{ type = "interim"; text = $txt } | ConvertTo-Json -Compress)
            [Console]::WriteLine($json)
            [Console]::Out.Flush()
        }
    }

    $onRec = Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -Action {
        $txt = $EventArgs.Result.Text
        if ($txt) {
            $json = (@{ type = "final"; text = $txt } | ConvertTo-Json -Compress)
            [Console]::WriteLine($json)
            [Console]::Out.Flush()
        }
    }

    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    [Console]::WriteLine('{"type":"ready","message":"Windows offline microphone active"}')
    [Console]::Out.Flush()

    # Wait until parent Electron process terminates this worker
    while ($true) {
        Start-Sleep -Milliseconds 250
    }
} catch {
    $msg = $_.Exception.Message -replace '"', '\"'
    [Console]::WriteLine("{`"type`":`"error`",`"message`":`"$msg`"}")
    [Console]::Out.Flush()
    exit 1
}
