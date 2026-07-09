(vl-load-com)
;; BricsCAD Automatic Document Loader
;; Automatically loads generate_sheets.lsp when any drawing in this folder is opened.
(if (findfile "generate_sheets.lsp")
  (progn
    (load "generate_sheets.lsp")
    (princ "\n[AUTO-LOAD] generate_sheets.lsp loaded automatically.")
  )
)
(princ)
