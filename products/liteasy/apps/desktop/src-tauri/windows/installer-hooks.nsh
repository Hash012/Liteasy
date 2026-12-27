!macro NSIS_HOOK_POSTINSTALL
  ; Update mode can preserve shortcuts created by an earlier Windows user context.
  IfFileExists "$SMPROGRAMS\${PRODUCTNAME}.lnk" 0 +2
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"

  IfFileExists "$DESKTOP\${PRODUCTNAME}.lnk" 0 +2
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"

  ; Register this build for Open With without changing the user's default.
  WriteRegStr HKCU "Software\Classes\${PRODUCTNAME}.Markdown" "" "${PRODUCTNAME} Markdown"
  WriteRegStr HKCU "Software\Classes\${PRODUCTNAME}.Markdown\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\${PRODUCTNAME}.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "${PRODUCTNAME}.Markdown" ""
  WriteRegStr HKCU "Software\Classes\.markdown\OpenWithProgids" "${PRODUCTNAME}.Markdown" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Push $R9
  ReadRegStr $R9 HKCU "Software\Classes\${PRODUCTNAME}.Markdown\shell\open\command" ""
  StrCmp $R9 '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"' 0 liteasy_markdown_done
    DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "${PRODUCTNAME}.Markdown"
    DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "${PRODUCTNAME}.Markdown"
    DeleteRegKey HKCU "Software\Classes\${PRODUCTNAME}.Markdown"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  liteasy_markdown_done:
  Pop $R9
!macroend
