;; ==========================================================================
;; BricsCAD AutoLISP Template Extractor
;; File: extract_template_info.lsp
;; Description: Extracts and prints layout setup properties (printer, paper size, 
;;              rotation, scale, stylesheet) and block/attribute details from 
;;              an existing template or drawing. Use this to copy setup values.
;; Compatibility: BricsCAD V20+ and AutoCAD
;; Written by: Google AI Studio CAD Specialist
;; ==========================================================================

(vl-load-com)

;; ==========================================================================
;; FUNCTION: ETI-GetPlotRotationName
;; Description: Helper to convert plot rotation integer to readable name.
;; ==========================================================================
(defun ETI-GetPlotRotationName (code)
  (cond
    ((= code 0) "0 Degrees (Landscape/Default)")
    ((= code 1) "90 Degrees (Portrait/Rotated)")
    ((= code 2) "180 Degrees")
    ((= code 3) "270 Degrees")
    (t (strcat "Unknown Rotation Code: " (itoa code)))
  )
)

;; ==========================================================================
;; FUNCTION: ETI-GetPaperUnitsName
;; Description: Helper to convert paper units integer to readable name.
;; ==========================================================================
(defun ETI-GetPaperUnitsName (code)
  (cond
    ((= code 0) "Inches")
    ((= code 1) "Millimeters")
    ((= code 2) "Pixels")
    (t (strcat "Unknown Unit Code: " (itoa code)))
  )
)

;; ==========================================================================
;; FUNCTION: ETI-GetPlotTypeName
;; Description: Helper to convert plot type integer to readable name.
;; ==========================================================================
(defun ETI-GetPlotTypeName (code)
  (cond
    ((= code 0) "Display")
    ((= code 1) "Extents")
    ((= code 2) "Limits")
    ((= code 3) "View")
    ((= code 4) "Window")
    ((= code 5) "Layout (Sheet)")
    (t (strcat "Unknown Plot Type Code: " (itoa code)))
  )
)

;; ==========================================================================
;; COMMAND: EXTRACTTEMPLATEINFO (Shortcut: ETI)
;; Description: Main command to extract and display template info.
;; ==========================================================================
(defun c:ExtractTemplateInfo (/ acadObj doc layouts lay name configName mediaName units rotation plotType stylesheet origin num den attribs tag val effectName insPt scaleX scaleY scaleZ)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  ;; Redirect output to the command text screen
  (textpage)
  
  (princ "\n==================================================================")
  (princ "\n       BRICSCAD TEMPLATE EXTRACTION REPORT                        ")
  (princ "\n==================================================================")
  (princ (strcat "\nSource Drawing: " (vla-get-name doc)))
  (princ "\n==================================================================")
  
  ;; Loop through each layout
  (vlax-for lay layouts
    (setq name (vla-get-name lay))
    
    (princ (strcat "\n\n>>> LAYOUT TAB: " name))
    (princ "\n-------------------------------------------------------------")
    
    (if (= (strcase name) "MODEL")
      (princ "\n(Model space layout properties skipped)")
      (progn
        ;; Get Plot configurations
        (setq configName (vl-catch-all-apply 'vla-get-configname (list lay)))
        (setq mediaName (vl-catch-all-apply 'vla-get-canonicalmedianame (list lay)))
        (setq units (vl-catch-all-apply 'vla-get-paperunits (list lay)))
        (setq rotation (vl-catch-all-apply 'vla-get-plotrotation (list lay)))
        (setq plotType (vl-catch-all-apply 'vla-get-plottype (list lay)))
        (setq stylesheet (vl-catch-all-apply 'vla-get-stylesheet (list lay)))
        
        ;; Get Custom Scale (num/den variables are modified by reference)
        (setq num 0.0 den 0.0)
        (vl-catch-all-apply 'vla-GetCustomScale (list lay 'num 'den))
        
        ;; Get Plot Origin
        (setq origin (vl-catch-all-apply 'vla-get-plotorigin (list lay)))
        (if (not (vl-catch-all-error-p origin))
          (setq origin (vlax-safearray->list (vlax-variant-value origin)))
          (setq origin nil)
        )
        
        ;; Print Page Setup Properties
        (princ (strcat "\n  * Printer Configuration:  " (if (vl-catch-all-error-p configName) "Error/Unknown" configName)))
        (princ (strcat "\n  * Canonical Paper Size:   " (if (vl-catch-all-error-p mediaName) "Error/Unknown" mediaName)))
        (princ (strcat "\n  * Paper Units:            " (if (vl-catch-all-error-p units) "Error" (ETI-GetPaperUnitsName units))))
        (princ (strcat "\n  * Plot Rotation:          " (if (vl-catch-all-error-p rotation) "Error" (ETI-GetPlotRotationName rotation))))
        (princ (strcat "\n  * Plot Area Type:         " (if (vl-catch-all-error-p plotType) "Error" (ETI-GetPlotTypeName plotType))))
        (princ (strcat "\n  * Plot stylesheet (CTB):  " (if (vl-catch-all-error-p stylesheet) "None" (if (= stylesheet "") "None (uses default)" stylesheet))))
        (princ (strcat "\n  * Custom Plot Scale:      " (rtos num 2 4) " Printed Inches = " (rtos den 2 4) " Drawing Units (Ratio: " (rtos (/ num den) 2 4) ")"))
        (if origin
          (princ (strcat "\n  * Plot Origin Offset:     X=" (rtos (car origin) 2 4) ", Y=" (rtos (cadr origin) 2 4)))
          (princ "\n  * Plot Origin Offset:     Unknown")
        )
        
        ;; Scan block space of layout for Title Blocks (Block References)
        (princ "\n\n  --- Block Reference & Title Block Scan ---")
        (vlax-for ent (vla-get-block lay)
          (if (= (vla-get-objectname ent) "AcDbBlockReference")
            (progn
              ;; Resolve block name handles dynamic block properties
              (setq effectName (vl-catch-all-apply 'vla-get-effectivename (list ent)))
              (if (vl-catch-all-error-p effectName)
                (setq effectName (vla-get-name ent))
              )
              
              (setq insPt (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))
              (setq scaleX (vla-get-xscalefactor ent))
              (setq scaleY (vla-get-yscalefactor ent))
              (setq scaleZ (vla-get-zscalefactor ent))
              
              (princ (strcat "\n  * Found Block:           \"" effectName "\""))
              (princ (strcat "\n    - Insertion Point:     (" (rtos (car insPt) 2 4) ", " (rtos (cadr insPt) 2 4) ", " (rtos (caddr insPt) 2 4) ")"))
              (princ (strcat "\n    - Scale Factor:        X=" (rtos scaleX 2 2) ", Y=" (rtos scaleY 2 2) ", Z=" (rtos scaleZ 2 2)))
              
              ;; Fetch Attribute properties if any
              (if (= (vla-get-hasattributes ent) :vlax-true)
                (progn
                  (setq attribs (vlax-invoke ent 'GetAttributes))
                  (princ "\n    - Block Attributes:")
                  (foreach attr attribs
                    (setq tag (vla-get-tagstring attr))
                    (setq val (vla-get-textstring attr))
                    (princ (strcat "\n      > Attribute Tag: [" tag "]  Value: \"" val "\""))
                  )
                )
                (princ "\n    - Block Attributes:    None")
              )
              (princ "\n    ---------------------------------------")
            )
          )
        )
      )
    )
  )
  
  (princ "\n==================================================================")
  (princ "\n       END OF EXTRACTION REPORT                                   ")
  (princ "\n==================================================================")
  (princ "\nTip: Copy this text from the BricsCAD Text Window (F2) for reference.")
  (princ "\n")
  (princ)
)

;; Shortcut command registration
(defun c:ETI ()
  (c:ExtractTemplateInfo)
)

(princ "\n[SUCCESS] extract_template_info.lsp loaded successfully.")
(princ "\nType 'EXTRACTTEMPLATEINFO' or 'ETI' in the template drawing to run.")
(princ)
