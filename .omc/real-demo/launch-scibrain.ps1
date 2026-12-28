$ErrorActionPreference = 'Stop'
$env:KB_RAG_PYTHON = 'C:\Users\87287\.pmstudio\kb-rag-venv\Scripts\python.exe'
$exe = 'D:\codes\dsh_workspace\dsh-desktop\dsh-plugin-desktop\node_modules\electron\dist\electron.exe'
$main = 'D:\codes\dsh_workspace\dsh-desktop\dsh-plugin-desktop\lib\main.js'
$p = Start-Process -FilePath $exe -ArgumentList @('--remote-debugging-port=9337', $main) -WorkingDirectory 'D:\codes\dsh_workspace\dsh-desktop\dsh-plugin-desktop' -PassThru
Write-Output ("LAUNCHED pid=" + $p.Id)
