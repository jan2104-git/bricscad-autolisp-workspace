;; ==========================================================================
;; BricsCAD AutoLISP Layout Automation Engine - Phase 1
;; File: layout-manager.lsp
;; Description: Prepares drawing layout structure by removing existing paper 
;;              space layouts and creating a fresh, ordered list of layouts.
;; Compatibility: Fully compatible with BricsCAD V20+ and AutoCAD
;; ==========================================================================

;; Load Visual LISP ActiveX Support
(vl-load-com)

;; ==========================================================================
;; FUNCTION: SetCustomDwgProp
;; Description: Sets or updates a custom property in the drawing summary info.
;; Arguments:   key (STR) - Name of the custom property.
;;              val (STR) - Value of the custom property.
;; Returns:     None
;; ==========================================================================
(defun SetCustomDwgProp (key val / acadObj doc sumInfo result)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  ;; Attempt to set the property first (if it exists)
  (setq result (vl-catch-all-apply 'vla-SetCustomProperty (list sumInfo key val)))
  ;; If setting failed, add it as a new custom property
  (if (vl-catch-all-error-p result)
    (vl-catch-all-apply 'vla-AddCustomProperty (list sumInfo key val))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetStandardDwgProp
;; Description: Sets a standard drawing property (Title, Author, Subject, Keywords, Comments).
;; Arguments:   propName (STR) - Property to set ("Title", "Author", "Subject", "Keywords", "Comments").
;;              val (STR) - Value to set.
;; Returns:     None
;; ==========================================================================
(defun SetStandardDwgProp (propName val / acadObj doc sumInfo)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (cond
    ((= (strcase propName) "TITLE") (vla-put-Title sumInfo val))
    ((= (strcase propName) "AUTHOR") (vla-put-Author sumInfo val))
    ((= (strcase propName) "SUBJECT") (vla-put-Subject sumInfo val))
    ((= (strcase propName) "KEYWORDS") (vla-put-Keywords sumInfo val))
    ((= (strcase propName) "COMMENTS") (vla-put-Comments sumInfo val))
  )
  (princ)
)

;; ==========================================================================
;; VERIFICATION REPORT — collects status lines from the higher-risk/newer generation steps
;; (block library imports, SLD placement, table row writes) as MAIN runs, then writes them to
;; verification_report.txt next to the drawing. Lets you scan one file for what happened instead
;; of eyeballing every sheet after each run.
;; ==========================================================================
(setq *RunLog* '())

(defun LogMsg (msg / )
  (setq *RunLog* (cons msg *RunLog*))
  (princ msg)
  (princ)
)

(defun WriteVerificationReport (/ f reportPath)
  (setq reportPath (strcat (getvar "DWGPREFIX") "verification_report.txt"))
  (setq f (open reportPath "w"))
  (if f
    (progn
      (write-line "=== AUTOLISP GENERATION VERIFICATION REPORT ===" f)
      (write-line (strcat "Drawing: " (getvar "DWGNAME")) f)
      (write-line "" f)
      (if *RunLog*
        (foreach line (reverse *RunLog*)
          (write-line line f)
        )
        (write-line "(No warnings or notable events logged this run.)" f)
      )
      (close f)
      (princ (strcat "\n\nVerification report written to: " reportPath))
    )
    (princ (strcat "\nWarning: Could not write verification report to " reportPath))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetLayout
;; Description: Retrieves a layout object by name (case-insensitive).
;; Arguments:   name (STR) - Name of the layout.
;; Returns:     The layout object if found, nil otherwise.
;; ==========================================================================
(defun GetLayout (name / acadObj doc layouts found)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq found nil)
  (vlax-for lay layouts
    (if (= (strcase (vla-get-name lay)) (strcase name))
      (setq found lay)
    )
  )
  found
)

;; ==========================================================================
;; FUNCTION: LayoutExists
;; Description: Checks if a layout exists within the active document.
;; Arguments:   name (STR) - Name of the layout to verify (case-insensitive).
;; Returns:     T if the layout exists, nil otherwise.
;; ==========================================================================
(defun LayoutExists (name)
  (if (GetLayout name) t nil)
)

;; ==========================================================================
;; FUNCTION: DeleteExistingLayouts
;; Description: Deletes all Paper Space layouts in the active drawing, 
;;              excluding the "Model" tab.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  (princ "\nPreparing drawing for clean rebuilding...")
  
  ;; Create a temporary layout to hold the paper space requirement
  (setq tempLay (vla-add layouts "CAD_Automation_Temp"))
  (vla-put-activelayout doc tempLay)
  
  ;; Collect all other paper space layout objects
  (setq layoutsToDelete '())
  (vlax-for lay layouts
    (setq name (vla-get-name lay))
    (if (and (/= (strcase name) "MODEL")
             (/= (strcase name) "CAD_AUTOMATION_TEMP"))
      (setq layoutsToDelete (cons lay layoutsToDelete))
    )
  )
  
  ;; Delete all other layouts
  (foreach lay layoutsToDelete
    (princ (strcat "\nDeleting layout: " (vla-get-name lay) "..."))
    (vl-catch-all-apply 'vla-delete (list lay))
  )
  (princ "\nCleanup of old layouts complete.")
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureLayout
;; Description: Configures the layout page setup (plotter, paper size, scale, etc.)
;;              by copying from Page Setup "T-1" if it exists, or manually 
;;              applying the properties from the screenshot configuration.
;; Arguments:   name (STR) - Name of the layout to configure.
;; Returns:     None
;; ==========================================================================
(defun ConfigureLayout (name / acadObj doc layouts lay plotConfigs setup origin)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout name))
  
  (princ (strcat "\nConfiguring page setup for layout: " name))
  
  ;; Try to copy from Page Setup "T-1" first
  (setq plotConfigs (vla-get-plotconfigurations doc))
  (setq setup nil)
  (vl-catch-all-apply
    '(lambda ()
       (setq setup (vla-item plotConfigs "T-1"))
     )
  )
  
  (if setup
    (progn
      (princ "\nCopying settings from Page Setup 'T-1'...")
      (vla-copyfrom lay setup)
    )
    (progn
      (princ "\nPage Setup 'T-1' not found. Applying settings manually...")
      
      ;; 1. Set Printer / Plotter configuration (try DWG To PDF.pc3 first, fallback to Print As PDF.pc3)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "DWG To PDF.pc3")))
        (vl-catch-all-apply 'vla-put-configname (list lay "Print As PDF.pc3"))
      )
      
      ;; 2. Set Paper size to ARCH full bleed D
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "ARCH_full_bleed_D_(36.00_x_24.00_Inches)"))
      
      ;; 3. Set Paper units to Inches (0 = Inches)
      (vl-catch-all-apply 'vla-put-paperunits (list lay 0))
      
      ;; 4. Set Drawing orientation to Landscape (0 = ac0degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay 0))
      
      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))
      
      ;; 6. Set Plot scale to exact 1:1 custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay 1.0 1.0))
      
      ;; 7. Set Plot offset to 0.0, 0.0
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(0.0 0.0))
      (vl-catch-all-apply 'vla-put-plotorigin (list lay origin))
      
      ;; 8. Set Plot Options
      (vl-catch-all-apply 'vla-put-plotwithlineweights (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotwithplotstyles (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotpaperspacelast (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-stylesheet (list lay ""))
    )
  )
  (vl-catch-all-apply 'vla-refreshplotdevice (list lay))
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddTextToLayout
;; Description: Adds an MText object to the Paper Space of a specified layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              textString (STR) - Text content.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;;              height (REAL) - Text height.
;; Returns:     None
;; ==========================================================================
(defun AddTextToLayout (layoutName textString x y height width / acadObj doc layouts lay block pt txt targetHeight targetWidth clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  ;; Clamp X and Y coordinates to stay inside sheet border (0.625 to 31.500 for X, 0.625 to 23.000 for Y)
  (setq clampedX (max 0.625 (min 31.500 x)))
  (setq clampedY (max 0.625 (min 23.000 y)))

  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list clampedX clampedY 0.0))
  
  (if (and height (> height 0.0))
    (setq targetHeight height)
    (setq targetHeight 0.1875)
  )
  
  (if (and width (> width 0.0))
    (setq targetWidth width)
    (setq targetWidth 9.5)
  )
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt targetWidth textString))
       (vla-put-height txt targetHeight)
       ;; Top-Left attachment point so text flows cleanly down and right inside the border
       (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
       (vla-put-insertionpoint txt pt)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertNotesMTextAt
;; Description: Inserts structured notes MText block into layout with bold header and clean paragraph line breaks.
;; Arguments:   layoutName (STR) - Target layout name.
;;              headerText (STR) - "NOTE:" or "NOTES:".
;;              notesList (LIST) - List of string note points.
;;              x, y (REAL) - Top-left insertion coordinates.
;;              boxWidth (REAL) - Width of text column for wrapping.
;; Returns:     None
;; ==========================================================================
(defun InsertNotesMTextAt (layoutName headerText notesList x y boxWidth / acadObj doc lay block pt txt targetWidth textStr lineIdx clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq block (vla-get-block lay))
      (setq clampedX (max 0.625 (min 31.500 x)))
      (setq clampedY (max 0.625 (min 23.000 y)))
      (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
      (vlax-safearray-fill pt (list clampedX clampedY 0.0))
      
      ;; Build structured text string with bold header in Verdana (matching drawing text style table) and newline separated points
      (setq textStr (strcat "{\fVerdana|b1|i0|c0|p34;" headerText "}"))
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "
" (itoa lineIdx) ". " noteItem))
        (setq lineIdx (1+ lineIdx))
      )
      
      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )
      
      (vl-catch-all-apply
        '(lambda ()
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-height txt 0.1875)
           (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
           (vla-put-insertionpoint txt pt)
         )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockExists
;; Description: Checks if a block definition exists in the active drawing.
;; Arguments:   name (STR) - Name of the block to verify.
;; Returns:     T if it exists, nil otherwise.
;; ==========================================================================
(defun BlockExists (name / acadObj doc blocks exists)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq blocks (vla-get-blocks doc))
  (setq exists nil)
  (vl-catch-all-apply
    '(lambda ()
       (if (vla-item blocks name)
         (setq exists t)
       )
     )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: EraseElementAtCoordinate
;; Description: Erases any block, text, or table entity located near (x, y) 
;;              in the specified layout when hidden from the web interface.
;; Arguments:   layoutName (STR) - Target layout name.
;;              x, y (REAL) - Coordinates in inches.
;; Returns:     None
;; ==========================================================================
(defun EraseElementAtCoordinate (layoutName x y / acadObj doc lay blockObj item pt px py)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq blockObj (vla-get-block lay))
      (vlax-for item blockObj
        (if (vlax-property-available-p item 'InsertionPoint)
          (progn
            (setq pt (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint item))))
            (setq px (car pt))
            (setq py (cadr pt))
            (if (and (< (abs (- px x)) 1.2) (< (abs (- py y)) 1.2))
              (vl-catch-all-apply 'vla-delete (list item))
            )
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawVerticalLineAt
;; Description: Draws a vertical divider line in Paper Space at x from y1 to y2.
;; ==========================================================================
(defun DrawVerticalLineAt (layoutName x y1 y2 / acadObj doc layouts lay block pt1 pt2)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x y2 0.0))
  (vl-catch-all-apply '(lambda () (vla-AddLine block pt1 pt2)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRightSideTitleBlockAt
;; Description: Inserts standard Right-Hand Title Block Table for plan details at (x, y).
;; ==========================================================================
(defun InsertRightSideTitleBlockAt (layoutName x y contentRows / acadObj doc lay block pt titleTable r val)
  (if (not (CustomTableAtCoordinateExists layoutName x y))
    (InsertCustomTableAt layoutName "{\fArial|b1;PROJECT & PLAN DETAILS}" x y 3.5000 23.2500 9 1 (list 3.5000) (list "SHEET TITLE & INFO") nil)
  )
  ;; Populate rows 2-8 with real sheet/project/revision/company info (contentRows), same table
  ;; every layout shares — computed per-sheet in lispGenerator.ts, not hardcoded here.
  (if contentRows
    (progn
      (setq titleTable (GetTableAtCoordinate layoutName x y))
      (if titleTable
        (progn
          (setq r 2)
          (foreach val contentRows
            (if (< r 9) (vl-catch-all-apply 'vla-SetText (list titleTable r 0 val)))
            (setq r (1+ r))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: TitleBlockInserted
;; Description: Checks if a title block is already inserted in the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              blockName (STR) - Name of the block.
;; Returns:     T if it already exists in layout Paper Space, nil otherwise.
;; ==========================================================================
(defun TitleBlockInserted (layoutName blockName / acadObj doc layouts lay block inserted name)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq name (vl-catch-all-apply 'vla-get-effectivename (list ent)))
        (if (vl-catch-all-error-p name)
          (setq name (vla-get-name ent))
        )
        (if (= (strcase name) (strcase blockName))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: EnsureTextStyleNotes
;; Description: Ensures that the Notes text style exists in the active drawing
;;              with the font file "verdana.ttf", height 0.0, width factor 1.0, and oblique angle 0.0.
;; ==========================================================================
(defun EnsureTextStyleNotes (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "Notes")))
    (progn
      (setq textStyle (vla-add textStyles "Notes"))
      (vla-put-fontfile textStyle "verdana.ttf")
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; ==========================================================================
;; FUNCTION: InsertTitleBlock
;; Description: Inserts the title block at (0, 0, 0) on the layout.
;; Arguments:   layoutName (STR) - Name of layout to insert title block on.
;; Returns:     None
;; ==========================================================================
(defun InsertTitleBlock (layoutName / acadObj doc layouts lay block pt name blockRef)
  (setq name "TITLE BLOCK_EV")
  (cond
    ((not (BlockExists name))
     (princ (strcat "\nWarning: Title block definition '" name "' not found in drawing."))
    )
    ((TitleBlockInserted layoutName name)
     (princ (strcat "\nTitle block '" name "' already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting title block '" name "' on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.0 0.0 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt name 1.0 1.0 1.0 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CatalogTableInserted
;; Description: Checks if a table with StyleName "Catalog Tables" at the Title Block coordinate
;;              already exists on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CatalogTableInserted (layoutName / acadObj doc layouts lay block inserted style insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 23.625 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertCatalogTable
;; Description: Inserts a catalog table at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj)
  (cond
    ((CatalogTableInserted layoutName)
     (princ (strcat "\nCatalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     ;; Ensure Notes text style is created
     (EnsureTextStyleNotes)
     
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 23.625 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Create table with 1 row, 1 column, row height 2.5, column width 31.75
          (setq tableObj (vla-AddTable block pt 1 1 2.5 31.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
          ;; Enable and configure table breaks
          (vl-catch-all-apply 'vla-put-EnableBreak (list tableObj :vlax-true))
          (vl-catch-all-apply 'vla-put-TableBreakHeight (list tableObj 2.75))
          (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list tableObj 1)) ; 1 = Right
          (vl-catch-all-apply 'vla-put-BreakSpacing (list tableObj 1.0))
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SheetCatalogTableInserted
;; Description: Checks if the Sheet Catalog table already exists at the correct coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun SheetCatalogTableInserted (layoutName / acadObj doc layouts lay block inserted insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 21.125 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertSheetCatalogTable
;; Description: Inserts a dynamic Sheet Catalog table on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertSheetCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj numRows i item layoutNameStr layoutTitleStr)
  (cond
    ((SheetCatalogTableInserted layoutName)
     (princ (strcat "\nSheet Catalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq numRows 10)
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting Sheet Catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 21.125 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Ensure Notes text style is created
          (EnsureTextStyleNotes)
          
          ;; Create table: numRows rows, 2 columns, row height 0.35, column width 2.75
          (setq tableObj (vla-AddTable block pt numRows 2 0.35 2.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
          ;; Set column widths
          (vla-SetColumnWidth tableObj 0 1.25)
          (vla-SetColumnWidth tableObj 1 4.25)
          
          ;; Set table headers
          (vla-SetText tableObj 0 0 "SHEET CATALOG")
          (vla-SetText tableObj 1 0 "SHEET#")
          (vla-SetText tableObj 1 1 "DESCRIPTION")
          
          ;; Populate layout data
          (setq i 0)
          (foreach item '(
         ("G-01" "COVER SHEET")
         ("G-02" "GENERAL NOTES")
         ("A-01" "SITE PLAN")
         ("E-01" "ENLARGED SITE PLAN")
         ("E-02" "MOUNTING DETAILS")
         ("E-03" "ELECTRICAL DIAGRAM AND CALCULATIONS")
         ("E-03.1" "VOLTAGE DROP AND CALCULATIONS")
         ("SS" "SPEC SHEETS")
          )
            (setq layoutNameStr (car item))
            (setq layoutTitleStr (cadr item))
            (vla-SetText tableObj (+ 2 i) 0 layoutNameStr)
            (vla-SetText tableObj (+ 2 i) 1 layoutTitleStr)
            (setq i (1+ i))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertConduitTable
;; Description: Inserts a conduit table at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              dataList (LIST) - List of lists of string cell values.
;; Returns:     None
;; ==========================================================================
(defun InsertConduitTable (layoutName pt dataList / acadObj doc layouts lay block ptSafearray tableObj colWidths headers i r c rowData val)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nInserting conduit table on layout: " layoutName))
  
  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Ensure Notes text style is created
       (EnsureTextStyleNotes)
       
       ;; Create table: 8 rows, 6 columns, row height 0.25, column width 2.66
       (setq tableObj (vla-AddTable block ptSafearray 8 6 0.25 2.66))
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
       
       ;; Set text style to Notes for all row types
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
       
       ;; Set text height: 0.125 for all row types
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
       
       ;; Set alignment: Middle Center (5) for all row types
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
       
       ;; Set column widths: total width should equal 16.0
       (setq colWidths '(2.0 2.5 3.0 3.0 3.5 2.0))
       (setq i 0)
       (foreach w colWidths
         (vla-SetColumnWidth tableObj i w)
         (setq i (1+ i))
       )
       
       ;; Set row heights: 0.25 for all rows
       (setq i 0)
       (while (< i 8)
         (vla-SetRowHeight tableObj i 0.25)
         (setq i (1+ i))
       )
       
       ;; Set table headers
       (vla-SetText tableObj 0 0 "{\\fVerdana|b1|i0|c0|p34;CONDUIT SCHEDULE}")
       
       (setq headers '("CONDUIT TAG" "SIZE & TYPE" "FROM" "TO" "CABLES / WIRES" "GROUND"))
       (setq i 0)
       (foreach h headers
         (vla-SetText tableObj 1 i (strcat "{\\fVerdana|b1|i0|c0|p34;" h "}"))
         (setq i (1+ i))
       )
       
       ;; Populate data cells from dataList
       (setq r 2)
       (foreach rowData dataList
         (setq c 0)
         (foreach val rowData
           (vla-SetText tableObj r c val)
           (setq c (1+ c))
         )
         (setq r (1+ r))
       )
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertWireCalculation
;; Description: Inserts a formatted MText block for wire calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertWireCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nInserting wire calculation notes on layout: " layoutName))
  
  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Ensure Notes text style is created
       (EnsureTextStyleNotes)
         ;; Create MText object: width = 9.5
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.1875)
       (vla-put-width mtextObj 9.5)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertOcpdCalculation
;; Description: Inserts a formatted MText block for OCPD calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertOcpdCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "
Inserting OCPD calculation notes on layout: " layoutName))
  
  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)
  
  (vl-catch-all-apply
    '(lambda ()
       (EnsureTextStyleNotes)
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.1875)
       (vla-put-width mtextObj 9.5)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawSheetBorderRect
;; Description: Draws a sheet boundary rectangle on a layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1 (REAL) - Lower-left corner coordinates.
;;              x2, y2 (REAL) - Upper-right corner coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawSheetBorderRect (layoutName x1 y1 x2 y2 / acadObj doc layouts lay block pts ptArray pline)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nDrawing sheet border rectangle on layout: " layoutName))
  
  (setq pts (list x1 y1 x2 y1 x2 y2 x1 y2))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq pline (vla-addlightweightpolyline block ptArray))
       (vla-put-closed pline :vlax-true)
       (vla-put-layer pline "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLine
;; Description: Draws a line entity from (x1, y1, z1) to (x2, y2, z2).
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1, z1 (REAL) - Start point coordinates.
;;              x2, y2, z2 (REAL) - End point coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawLine (layoutName x1 y1 z1 x2 y2 z2 / acadObj doc layouts lay block pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 z1))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 z2))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline block pt1 pt2))
       (vla-put-layer lineObj "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetTableAtCoordinate
;; Description: Finds a table object at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     The table object if found, nil otherwise.
;; ==========================================================================
(defun GetTableAtCoordinate (layoutName x y / acadObj doc layouts lay block foundTable insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq foundTable nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq foundTable ent)
        )
      )
    )
  )
  foundTable
)

;; ==========================================================================
;; FUNCTION: GetTableHeightOrFallback
;; Description: Gets height of table at coordinate, or returns fallback value.
;; Arguments:   layoutName (STR) - Layout name.
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              fallback (REAL) - Fallback height value.
;; Returns:     Table height if found, fallback otherwise.
;; ==========================================================================
(defun GetTableHeightOrFallback (layoutName x y fallback / tableObj h)
  (setq tableObj (GetTableAtCoordinate layoutName x y))
  (if tableObj
    (progn
      (setq h (vl-catch-all-apply 'vla-get-height (list tableObj)))
      (if (vl-catch-all-error-p h)
        fallback
        h
      )
    )
    fallback
  )
)

;; ==========================================================================
;; FUNCTION: InsertMLeaderAt
;; Description: Inserts an MLeader on layout with specified text.
;; Arguments:   layoutName (STR) - Name of layout.
;;              startX, startY (REAL) - Arrowhead coordinates.
;;              endX, endY (REAL) - Text coordinate.
;;              textString (STR) - MLeader text.
;; Returns:     None
;; ==========================================================================
(defun InsertMLeaderAt (layoutName startX startY endX endY textString / acadObj doc layouts lay block pts ptArray mleaderObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nInserting MLeader on layout: " layoutName))
  
  (setq pts (list startX startY 0.0 endX endY 0.0))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 5)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq mleaderObj (vla-AddMLeader block ptArray 0))
       (vla-put-TextString mleaderObj textString)
       (vla-put-TextHeight mleaderObj 0.125)
       (vla-put-TextStyleName mleaderObj "Notes")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CustomTableAtCoordinateExists
;; Description: Checks if a table already exists at the given coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CustomTableAtCoordinateExists (layoutName x y / acadObj doc layouts lay block exists insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertCustomTableAt
;; Description: Inserts a custom CAD table at the specified coordinate.
;; Arguments:   layoutName (STR) - Layout name.
;;              title (STR) - Table title (Row 0).
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              width (REAL) - Total table width.
;;              height (REAL) - Total table height.
;;              numRows (INT) - Number of rows.
;;              numCols (INT) - Number of columns.
;;              colWidths (LIST) - List of column width reals.
;;              headers (LIST) - List of header strings (Row 1).
;;              rowsData (LIST) - List of row-lists of cell strings (Row 2+), or nil for none.
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData / acadObj doc layouts lay block pt tableObj i r c rowData val)
  (EnsureTextStyleNotes)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Create table object
       (setq tableObj (vla-AddTable block pt numRows numCols (/ height (float numRows)) (/ width (float numCols))))
       
       ;; Set row heights: Row 0 is Title (0.4375), other rows adjust dynamically based on count
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (cond
         ((= numRows 2)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 (- height 0.4375)))
         )
         ((= numRows 3)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 0.35))
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 2 (- height 0.7875)))
         )
         ((> numRows 3)
          (setq r 1)
          (while (< r numRows)
            (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r 0.35))
            (setq r (1+ r))
          )
         )
       )
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
       
       ;; Set text style to Notes for all row types
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; Title
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; Header
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; Data
       
       ;; Set text height: 0.125 for all row types
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
       
       ;; Set alignment: Middle Center (5) for all row types
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
       
       ;; Set column widths if provided
       (if colWidths
         (progn
           (setq i 0)
           (foreach w colWidths
             (vla-SetColumnWidth tableObj i w)
             (setq i (1+ i))
           )
         )
       )
       
       ;; Set table title
       (vla-SetText tableObj 0 0 title)
       
       ;; Set table headers if provided
       (if headers
         (progn
           (setq i 0)
           (foreach h headers
             (vla-SetText tableObj 1 i h)
             (setq i (1+ i))
           )
         )
       )

       ;; Populate data rows (Row 2+) if provided — this is what makes the table show real
       ;; project data instead of just a title + empty headers.
       (if rowsData
         (progn
           (setq r 2)
           (foreach rowData rowsData
             (if (< r numRows)
               (progn
                 (setq c 0)
                 (foreach val rowData
                   (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
                   (setq c (1+ c))
                 )
                 (setq r (1+ r))
               )
             )
           )
         )
       )
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockAtCoordinateExists
;; Description: Checks if a block reference with style name already exists at a coordinate.
;; ==========================================================================
(defun BlockAtCoordinateExists (layoutName blockName x y / acadObj doc layouts lay block exists effName insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq effName (vl-catch-all-apply '(lambda () (vla-get-effectivename ent))))
        (if (vl-catch-all-error-p effName)
          (setq effName (vl-catch-all-apply '(lambda () (vla-get-name ent))))
        )
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (not (vl-catch-all-error-p effName))
                 (= (strcase effName) (strcase blockName))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01)
            )
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertBlockAt
;; Description: Inserts a block definition at coordinates with a scale factor.
;; ==========================================================================
(defun InsertBlockAt (layoutName blockName x y scale / acadObj doc layouts lay block pt blockRef)
  (cond
    ((not (BlockExists blockName))
     (princ (strcat "\nWarning: Block definition '" blockName "' not found in drawing."))
    )
    ((BlockAtCoordinateExists layoutName blockName x y)
     (princ (strcat "\nBlock '" blockName "' already exists at (" (rtos x) "," (rtos y) ") on layout: " layoutName ". Skipping."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt (list x y 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt blockName scale scale scale 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetDynamicBlockPropertyAuto
;; Description: Sets a dynamic/parametric property on a VLA-Object entity.
;;              Tries vla-GetAllowedValues first, falling back to typical string properties.
;; ==========================================================================
(defun SetDynamicBlockPropertyAuto (ent propValue / vlaObj props prop allowed varVal allowedList matchFound pName)
  (if (and ent propValue (/= propValue ""))
    (progn
      (setq vlaObj (vlax-ename->vla-object ent))
      (setq props nil)
      (vl-catch-all-apply
        '(lambda ()
          (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties vlaObj))))
        )
      )
      (if props
        (foreach prop props
          (setq pName (vla-get-PropertyName prop))
          (setq allowed (vl-catch-all-apply 'vla-GetAllowedValues (list prop)))
          (setq allowedList nil)
          (if (and allowed (not (vl-catch-all-error-p allowed)))
            (foreach val (vlax-safearray->list (vlax-variant-value allowed))
              (setq allowedList (cons (strcase (vl-prin1-to-string (vlax-variant-value val))) allowedList))
            )
          )
          (if (or (member (strcase (strcat """ propValue """)) allowedList)
                  (member (strcase propValue) allowedList)
                  (wcardmatch (strcase pName) "*VISIBIL*")
                  (wcardmatch (strcase pName) "*VOLT*")
                  (wcardmatch (strcase pName) "*TYPE*")
              )
            (vl-catch-all-apply 'vla-put-Value (list prop (vlax-make-variant propValue vlax-vbString)))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; COMMAND: C:DUMPPROPS
;; Description: Dumps all dynamic/parametric block properties of entities in Model Space to block_props.txt.
;; ==========================================================================
(defun C:DUMPPROPS (/ f doc ms ent bName effName props prop pName allowed allowedValList val)
  ;; Writes next to the current drawing file — no machine-specific path, works for any user
  (setq f (open (strcat (getvar "DWGPREFIX") "block_props.txt") "w"))
  (if f
    (progn
      (write-line "=== DYNAMIC BLOCK PROPERTIES DUMP ===" f)
      (setq doc (vla-get-activedocument (vlax-get-acad-object)))
      (setq ms (vla-get-modelspace doc))
      (vlax-for ent ms
        (if (= (vla-get-ObjectName ent) "AcDbBlockReference")
          (progn
            (setq bName (vla-get-Name ent))
            (setq effName (vl-catch-all-apply 'vla-get-effectivename (list ent)))
            (if (vl-catch-all-error-p effName) (setq effName bName))
            (write-line (strcat "Block Insert: " bName " (Effective: " effName ")") f)
            (setq props nil)
            (vl-catch-all-apply
              '(lambda ()
                (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties ent))))
              )
            )
            (if props
              (foreach prop props
                (setq pName (vla-get-PropertyName prop))
                (setq allowedValList nil)
                (vl-catch-all-apply
                  '(lambda ()
                    (setq allowed (vla-GetAllowedValues prop))
                    (if (and allowed (not (vl-catch-all-error-p allowed)))
                      (foreach val (vlax-safearray->list (vlax-variant-value allowed))
                        (setq allowedValList (cons (vlax-variant-value val) allowedValList))
                      )
                    )
                  )
                )
                (write-line (strcat "  Property: '" pName "' | Value: " (vl-prin1-to-string (vlax-variant-value (vla-get-Value prop))) " | Allowed: " (vl-prin1-to-string allowedValList)) f)
              )
              (write-line "  No dynamic properties." f)
            )
          )
        )
      )
      (close f)
      (princ "
block_props.txt successfully written using ActiveX!")
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLayoutBlocks
;; Description: Inserts layout-specific template blocks dynamically.
;; ==========================================================================
(defun InsertLayoutBlocks (layoutName / name y1 y2 y3 y4 h1 h2 h3 y_map h_map y_notes h_notes tbRef scopeTable infoTable labels r label)
  (setq name (strcase layoutName))
  ;; Universal Sheet Border & Right Title Block Divider Line on ALL Sheets
  (DrawSheetBorderRect layoutName 0.3750 0.3750 35.6250 23.6250)
  (DrawVerticalLineAt layoutName 32.1250 0.3750 23.6250)
  (EraseElementAtCoordinate layoutName 0.3750 23.6250)

  (cond
    ((= name "G-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: G-01 - COVER SHEET" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (setq tbRef (InsertBlockAt layoutName "TITLE BLOCK" 5.8750 23.6250 1.0000))
     (if tbRef
       (vl-catch-all-apply 'vla-put-XScaleFactor (list tbRef 0.8264))
     )
     (InsertSheetCatalogTable layoutName)
     (EraseElementAtCoordinate layoutName 0.3750 0.3750)
     (setq y_map 21.1250)
     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_map))
       (InsertCustomTableAt layoutName "{\\fArial|b1;LOCATION MAP}" 5.8750 y_map 19.1875 11.0000 2 1 (list 19.1875) nil)
     )
     (setq h_map (GetTableHeightOrFallback layoutName 5.8750 y_map 11.0000))
     
     (setq y_notes (- y_map h_map))
     (setq h_notes (- y_notes 0.3750))
     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_notes))
       (InsertCustomTableAt layoutName "{\\fArial|b1;GENERAL NOTES}" 5.8750 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil)
     )
     (if (not (CustomTableAtCoordinateExists layoutName 15.46875 y_notes))
       (InsertCustomTableAt layoutName "{\\fArial|b1;ENGINEERING SCOPE OF WORK}" 15.46875 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil)
     )
     (setq y1 21.1250)
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y1))
       (InsertCustomTableAt layoutName "{\\fArial|b1;LOCATION INFORMATION}" 25.0625 y1 7.0625 4.5 12 2 (list 2.96875 4.09375) nil)
     )
     (setq h1 (GetTableHeightOrFallback layoutName 25.0625 y1 4.5))
     
     ;; Format LOCATION INFORMATION table (2 columns: Label, Details) with hidden inside gridlines
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y1))
     (if infoTable
       (progn
         ;; Set row 1 type to Data row
         (vl-catch-all-apply 'vla-SetRowType (list infoTable 1 4))
         
         (vla-SetText infoTable 1 0 "SITE COORDINATES")
         (vla-SetText infoTable 1 1 "")
         (vla-SetText infoTable 2 0 "ADDRESS")
         (vla-SetText infoTable 2 1 "")
         (vla-SetText infoTable 3 0 "CITY")
         (vla-SetText infoTable 3 1 "")
         (vla-SetText infoTable 4 0 "STATE")
         (vla-SetText infoTable 4 1 "")
         (vla-SetText infoTable 5 0 "ZIP")
         (vla-SetText infoTable 5 1 "")
         (vla-SetText infoTable 6 0 "COUNTY")
         (vla-SetText infoTable 6 1 "")
         (vla-SetText infoTable 7 0 "PERMITTING AUTHORITY")
         (vla-SetText infoTable 7 1 "")
         (vla-SetText infoTable 8 0 "UTILITY")
         (vla-SetText infoTable 8 1 "")
         (vla-SetText infoTable 9 0 "EV CHARGER NAME")
         (vla-SetText infoTable 9 1 "DUAL-PORT EVSE-240V")
         (vla-SetText infoTable 10 0 "EV CHARGER MODEL")
         (vla-SetText infoTable 10 1 "CPF50-L18")
         (vla-SetText infoTable 11 0 "MANUFACTURER")
         (vla-SetText infoTable 11 1 "CHARGEPOINT")
         
         ;; Format cells and gridlines
         (setq r 1)
         (while (<= r 11)
           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 8 :vlax-false))
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 1 4 :vlax-false))
           (if (< r 11)
             (progn
               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 2 :vlax-false))
               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 1 2 :vlax-false))
               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable (1+ r) 0 1 :vlax-false))
               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable (1+ r) 1 1 :vlax-false))
             )
           )
           (setq r (1+ r))
         )
         (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))
         (vl-catch-all-apply 'vla-Update (list infoTable))
       )
     )
     
     (setq y2 (- y1 h1))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y2))
       (InsertCustomTableAt layoutName "{\\fArial|b1;APPLICABLE CODES AND COMPLIANCE}" 25.0625 y2 7.0625 5.3750 2 1 (list 7.0625) nil)
     )
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y2))
     (if infoTable (vl-catch-all-apply 'vla-SetText (list infoTable 1 0 "NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE\\P2020 NATIONAL ELECTRICAL CODE (NEC)\\P2021 INTERNATIONAL BUILDING CODE (IBC)\\P2021 INTERNATIONAL FIRE CODE (IFC)\\PADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS")))
     (setq h2 (GetTableHeightOrFallback layoutName 25.0625 y2 5.3750))
     
     (setq y3 (- y2 h2))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y3))
       (InsertCustomTableAt layoutName "{\\fArial|b1;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 5.6250 16 2 (list 2.96875 4.09375) (list "{\\fArial|b1;PROJECT SCOPE}" "{\\fArial|b1;DETAILS}"))
     )
     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))
     
     ;; Populate PROJECT SCOPE OF WORK table dynamic rows
     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))
     (if scopeTable
       (progn
         (vla-SetText scopeTable 2 0 "NO OF EVCS")
         (vla-SetText scopeTable 2 1 "2")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 2 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 2 1 4))
         (vla-SetText scopeTable 3 0 "EVCS MFG. & MODEL")
         (vla-SetText scopeTable 3 1 "CHARGEPOINT CPF50")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 3 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 3 1 4))
         (vla-SetText scopeTable 4 0 "EVCS MOUNTING")
         (vla-SetText scopeTable 4 1 "BOLLARD / PEDESTAL MOUNT")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 4 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 4 1 4))
         (vla-SetText scopeTable 5 0 "SERVICE")
         (vla-SetText scopeTable 5 1 "NEW 40A DEDICATED BRANCH CIRCUITS")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 5 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 5 1 4))
         (vla-SetText scopeTable 6 0 "PEDESTAL QTY.")
         (vla-SetText scopeTable 6 1 "1")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 6 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 6 1 4))
         (vla-SetText scopeTable 7 0 "BOLLARD QTY")
         (vla-SetText scopeTable 7 1 "2")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 7 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 7 1 4))
         (vla-SetText scopeTable 8 0 "WHEELSTOP QTY")
         (vla-SetText scopeTable 8 1 "2")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 8 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 8 1 4))
         (vla-SetText scopeTable 9 0 "SIGNAGE QTY")
         (vla-SetText scopeTable 9 1 "2")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 9 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 9 1 4))
         (vla-SetText scopeTable 10 0 "NO OF ACCESSIBLE EVCS")
         (vla-SetText scopeTable 10 1 "1")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 10 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 10 1 4))
         (vla-SetText scopeTable 11 0 "ASCE")
         (vla-SetText scopeTable 11 1 "7-16")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 11 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 11 1 4))
         (vla-SetText scopeTable 12 0 "WIND SPEED")
         (vla-SetText scopeTable 12 1 "115 MPH")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 12 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 12 1 4))
         (vla-SetText scopeTable 13 0 "SNOW LOAD")
         (vla-SetText scopeTable 13 1 "0 PSF")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 13 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 13 1 4))
         (vla-SetText scopeTable 14 0 "WIND EXPOSURE CAT.")
         (vla-SetText scopeTable 14 1 "C")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 14 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 14 1 4))
         (vla-SetText scopeTable 15 0 "RISK CATEGORY")
         (vla-SetText scopeTable 15 1 "II")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 15 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 15 1 4))
         ;; Enable table breaks for PROJECT SCOPE OF WORK table
         (vl-catch-all-apply 'vla-put-EnableBreak (list scopeTable :vlax-true))
         (vl-catch-all-apply 'vla-put-TableBreakHeight (list scopeTable 10.0625))
         (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list scopeTable 2)) ; 2 = Left
         (vl-catch-all-apply 'vla-put-BreakSpacing (list scopeTable 1.0))
         (vl-catch-all-apply 'vla-put-RepeatTopLabels (list scopeTable :vlax-false))
         (vl-catch-all-apply 'vla-put-RepeatBottomLabels (list scopeTable :vlax-false))
         (vl-catch-all-apply 'vla-RecomputeTableBlock (list scopeTable :vlax-true))
         (vl-catch-all-apply 'vla-RecomputeTable (list scopeTable))
         (vl-catch-all-apply 'vla-Update (list scopeTable))
       )
     )
     
     (setq y4 (- y3 h3))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y4))
       (InsertCustomTableAt layoutName "{\\fArial|b1;VICINITY MAP}" 25.0625 y4 7.0625 (- y4 0.3750) 2 1 (list 7.0625) nil)
     )
     ;; -----------------------------------------------------------------------------------
     ;; MLeader: EVCS Location label in Vicinity Map detail area
     (InsertMLeaderAt layoutName 28.5625 3.3125 29.2000 3.9000 "PROPOSED EVCS LOCATION")
    )
    ((= name "G-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: G-02 - GENERAL NOTES" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (EraseElementAtCoordinate layoutName 21.6250 23.0000)
    )
    ((= name "A-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: A-01 - SITE PLAN" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
    )
    ((= name "E-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-01 - ENLARGED SITE PLAN" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (InsertNotesMTextAt layoutName "NOTES:" (list "SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM." "ALL EQUIPMENT AND TERMINALS MUST BE MINIMUM 75°C RATED." "THE INSTALLATION OF TWO 600-AMPERE EV DISTRIBUTION PANEL BREAKERS MEETS THE COMPLIANCE REQUIREMENTS SPECIFIED IN CEC SECTION 625.43." "LOAD MANAGEMENT (SOFTWARE BASED) FOR EV CHARGER WILL LIMIT TOTAL CURRENT ON EACH PHASE TO NOT EXCEED 960A CONTINUOUS (1200A PANEL/OCPD RATING) ON THE EVCS DISTRIBUTION PANEL.") 5.6500 11.9600 9.5)
     (InsertBlockAt layoutName "Ref point" 5.6500 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 23.6525 1.0000)
     (InsertBlockAt layoutName "NA2" 31.4319 0.8653 0.5200)
     (InsertBlockAt layoutName "Ref point" 32.0856 0.2847 1.0000)
     (InsertBlockAt layoutName "NA2" -3.2910 27.2779 0.5200)
     (InsertBlockAt layoutName "Ref point" -10.8002 26.6170 1.0000)
     (InsertBlockAt layoutName "Ref point" 32.9146 -27.6016 1.0000)
     (InsertBlockAt layoutName "Ref point" 5.6500 11.9686 1.0000)
     (InsertBlockAt layoutName "Ref point" 5.6500 -2.8455 1.0000)
     (InsertBlockAt layoutName "A$C69E32D9E" 1.2496 18.2311 1.0000)
    )
    ((= name "E-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-02 - MOUNTING DETAILS" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (InsertBlockAt layoutName "bollard elevation" 2.4797 15.0390 1.0000)
     (InsertBlockAt layoutName "reach range and bollard" 0.0000 0.0000 1.0000)
     (InsertBlockAt layoutName "pick point" 18.6352 16.7159 1.0000)
     (InsertBlockAt layoutName "pick point" 25.2613 18.4054 0.6800)
     (InsertBlockAt layoutName "pick point" 27.8614 14.1727 1.0600)
     (InsertBlockAt layoutName "pick point" 25.7642 8.0835 0.5000)
     (InsertBlockAt layoutName "pick point" 18.5041 8.7534 1.0000)
     (InsertBlockAt layoutName "pick point" 15.4534 18.4003 0.6800)
    )
    ((= name "E-03")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03 - ELECTRICAL DIAGRAM AND CALCULATIONS" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (AddTextToLayout layoutName "{\\b1;ELECTRICAL DIAGRAM AND CALCULATIONS}" 0.6250 23.1875 0.25 9.5)
     (InsertNotesMTextAt layoutName "NOTES:" (list "SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM." "ALL EQUIPMENT AND TERMINALS MUST BE MINIMUM 75°C RATED." "THE INSTALLATION OF TWO 600-AMPERE EV DISTRIBUTION PANEL BREAKERS MEETS THE COMPLIANCE REQUIREMENTS SPECIFIED IN CEC SECTION 625.43." "LOAD MANAGEMENT (SOFTWARE BASED) FOR EV CHARGER WILL LIMIT TOTAL CURRENT ON EACH PHASE TO NOT EXCEED 960A CONTINUOUS (1200A PANEL/OCPD RATING) ON THE EVCS DISTRIBUTION PANEL.") 0.6250 22.5000 9.5)
     (InsertWireCalculation layoutName (list 0.6250 7.5000 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1A) (Al):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 4\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 1200A/4 = 300A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1.00 X 350A = 318.5A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - 500 kcmil, 75°C RATED = 310A" "\n"
      "310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 318.5A > 300A, AND {\\b1;500 kcmil} IS SUFFICIENT" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1B) (Al):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 4\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 1200A/4 = 300A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1.00 X 350A = 318.5A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - 500 kcmil, 75°C RATED = 310A" "\n"
      "310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 318.5A > 300A, AND {\\b1;500 kcmil} IS SUFFICIENT" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1C) (Al):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 4\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 1200A/4 = 300A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1.00 X 350A = 318.5A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - 500 kcmil, 75°C RATED = 310A" "\n"
      "310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 318.5A > 300A, AND {\\b1;500 kcmil} IS SUFFICIENT" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1D) (Al):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 4\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 1200A/4 = 300A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1.00 X 350A = 318.5A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - 500 kcmil, 75°C RATED = 310A" "\n"
      "310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 318.5A > 300A, AND {\\b1;500 kcmil} IS SUFFICIENT"))
     (if (not (CustomTableAtCoordinateExists layoutName 10.6250 7.0000))
       (InsertCustomTableAt layoutName "{\\fArial|b1;CONDUIT SCHEDULE (TABLE)}" 10.6250 7.0000 11.9000 2.2500 5 6 (list 1.5000 1.8000 1.8000 1.8000 3.2000 1.8000) (list "CONDUIT ID" "SIZE" "FROM" "TO" "CONDUCTORS" "FILL %") nil)
     )
     (InsertOcpdCalculation layoutName (list 22.0000 7.5000 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LOCPD SIZING & LOAD CALCULATIONS (EVCS-DIST-PANEL)\\l}" "\n"
      "" "\n"
      "\\P{\\fVerdana|b1|i0|c0|p34;1. DESIGN LOAD PARAMETERS:}" "\n"
      "   - Equipment / Panel Tag: EVCS-DIST-PANEL" "\n"
      "   - Max Charger Power: 19,200 VA" "\n"
      "   - Number of Chargers: 2 EA" "\n"
      "   - Total System Apparent Power: 38,400 VA" "\n"
      "   - Supply Voltage & Phase: 480V 3-Phase (Denominator = 480 x 1.732 = 831.36)" "\n"
      "" "\n"
      "\\P{\\fVerdana|b1|i0|c0|p34;2. LOAD CURRENT & OCPD FORMULA CALCULATION:}" "\n"
      "   Formula: I_ocpd = [(MAX CHARGER POWER x NO. OF CHARGERS) / (480 x 1.732)] x 1.25" "\n"
      "   - Continuous Load Current (I_load) = (38,400 VA) / 831.36 = 46.19 A" "\n"
      "   - Safety Multiplier (Continuous Duty 125% per CEC 625.43 & NEC 210.20) = 1.25" "\n"
      "   - Minimum Required OCPD Ampacity = 46.19 A x 1.25 = 57.74 A" "\n"
      "" "\n"
      "\\P{\\fVerdana|b1|i0|c0|p34;3. OVERCURRENT PROTECTION DEVICE (OCPD) SELECTION:}" "\n"
      "   - Protection Device Type: Circuit Breaker" "\n"
      "   - Minimum Standard Rating [NEC 240.6(A)]: 60 A" "\n"
      "   - Installed OCPD Rating: 60 A Breaker" "\n"
      "   - Status: SUFFICIENT (PASS) (60 A Breaker >= 57.74 A Required)" "\n"
      "" "\n"
      "\\P{\\fVerdana|b1|i0|c0|p34;4. COMPLIANCE & TERMINAL RATING NOTES:}" "\n"
      "   - All equipment, terminals, and circuit protection shall be minimum 75°C rated per NEC 110.14(C)." "\n"
      "   - Installation complies with CEC Section 625.43 for continuous load overcurrent protection."))
    )
    ((= name "E-03.1")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03.1 - VOLTAGE DROP AND CALCULATIONS" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 -0.0480 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 23.6525 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 15.8619 1.0000)
    )
    ((or (= name "SS") (= name "SS-01") (= name "SS"))
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: SS - SPEC SHEETS" "PROJECT: -" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "-"))
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 23.6525 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 10.3538 1.0000)
    )
  )
  (princ)
)

;; ==========================================================================
;; SINGLE LINE DIAGRAM (SLD) — helper functions
;; Draws directly onto each E-03.x sheet's own paper space (no model-space viewport).
;; ==========================================================================

;; Creates a layer if it doesn't already exist — SLD symbols/wires/labels are kept on their
;; own layers so a re-run can cleanly erase and rebuild just the diagram (see PurgeLayerEntities).
(defun EnsureLayerExists (layerName colorIndex / acadObj doc layers existing)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layers (vla-get-layers doc))
  (setq existing (vl-catch-all-apply 'vla-item (list layers layerName)))
  (if (vl-catch-all-error-p existing)
    (vl-catch-all-apply
      '(lambda ()
         (setq existing (vla-add layers layerName))
         (vla-put-color existing colorIndex)
       )
    )
  )
  (princ)
)

;; Erases every entity on the given layer, across every layout — run before redrawing the SLD
;; so project-data changes (a new charger, a reflowed tree) never leave stale symbols/wires
;; behind at old coordinates.
(defun PurgeLayerEntities (layerName / acadObj doc lay ent entLayer toDelete e)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (vlax-for lay (vla-get-layouts doc)
    (setq toDelete '())
    (vl-catch-all-apply
      '(lambda ()
         (vlax-for ent (vla-get-block lay)
           (setq entLayer (vl-catch-all-apply 'vla-get-layer (list ent)))
           (if (and entLayer (not (vl-catch-all-error-p entLayer)) (= (strcase entLayer) (strcase layerName)))
             (setq toDelete (cons ent toDelete))
           )
         )
       )
    )
    (foreach e toDelete (vl-catch-all-apply 'vla-delete (list e)))
  )
  (princ)
)

;; Imports a block DEFINITION from a shared library .dwg (local or network/UNC path) into the
;; active drawing, if it isn't already present — copies the definition only, doesn't insert an
;; instance. Lets every project pull SLD symbols from one maintained library file instead of
;; requiring each project to start from a hand-kept master template.
(defun EnsureBlockAvailable (blockName libraryPath / acadObj doc docs srcDoc srcBlocks defn objArr)
  (cond
    ((or (not blockName) (= blockName ""))
     (princ)
    )
    ((BlockExists blockName)
     (princ)
    )
    ((or (not libraryPath) (= libraryPath "") (not (findfile libraryPath)))
     (LogMsg (strcat "\n[SLD] MISSING: Block '" blockName "' not in drawing, and library path is missing/invalid: '" libraryPath "'."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq docs (vla-get-documents acadObj))
     (setq srcDoc nil)
     (vl-catch-all-apply '(lambda () (setq srcDoc (vla-open docs libraryPath :vlax-true))))
     (if srcDoc
       (progn
         (setq srcBlocks (vla-get-blocks srcDoc))
         (setq defn nil)
         (vl-catch-all-apply '(lambda () (setq defn (vla-item srcBlocks blockName))))
         (if defn
           (progn
             (setq objArr (vlax-make-safearray vlax-vbObject (cons 0 0)))
             (vlax-safearray-put-element objArr 0 defn)
             (vl-catch-all-apply '(lambda () (vla-copyobjects srcDoc (vlax-make-variant objArr) (vla-get-blocks doc))))
             (LogMsg (strcat "\n[SLD] OK: Imported block '" blockName "' from library."))
           )
           (LogMsg (strcat "\n[SLD] MISSING: Block '" blockName "' not found inside library file '" libraryPath "'."))
         )
         (vl-catch-all-apply 'vla-close (list srcDoc :vlax-false))
       )
       (LogMsg (strcat "\n[SLD] ERROR: Could not open block library at '" libraryPath "'."))
     )
    )
  )
  (princ)
)

;; Inserts one SLD symbol instance directly onto layoutName's own paper space and applies the
;; dynamic Type/Visibility property — mirrors InsertBlockAt but (a) targets an E-SLD-SYMBOLS
;; layer and (b) correctly captures the inserted block reference so SetDynamicBlockPropertyAuto
;; actually runs (InsertBlockAt has a known return-value bug elsewhere in this file — left as-is
;; there since other code already depends on its current behavior; this is a fresh function).
(defun InsertSldSymbol (layoutName blockName x y scale propValue / acadObj doc lay block pt blockRef)
  (cond
    ((or (not blockName) (= blockName "")) (princ))
    ((not (BlockExists blockName))
     (LogMsg (strcat "\n[SLD] SKIPPED: Block '" blockName "' still not available — insert skipped."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt (list x y 0.0))
     (setq blockRef nil)
     (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock block pt blockName scale scale scale 0.0))))
     (if blockRef
       (progn
         (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS"))
         (if (and propValue (/= propValue ""))
           (vl-catch-all-apply '(lambda () (SetDynamicBlockPropertyAuto (vlax-vla-object->ename blockRef) propValue)))
         )
       )
     )
    )
  )
  (princ)
)

;; Draws one SLD symbol's GEOMETRY directly — no block library/template dependency at all.
;; Replicates the standard one-line-diagram symbol set with plain primitives (circles,
;; rectangles, text), the same way DrawSheetBorderRect/DrawLine already draw everything else
;; in this file: transformer = two overlapping circles, meter = circled "M", EV charger =
;; circled "EV", panel = rectangle with a center bus line, generic load = small rectangle,
;; upstream reference = a wide flat rectangle. Used whenever no real block name is configured
;; for that symbol kind (see InsertSldSymbol for the alternative real-block path).
(defun DrawSldSymbolByKind (layoutName kind x y scale / acadObj doc lay block r pt pt2 c1 c2 pline ptArray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq r (* 0.15 scale))
  (vl-catch-all-apply
    '(lambda ()
       (cond
         ((= kind "transformer")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list (- x (* r 0.6)) y 0.0))
          (setq c1 (vla-addcircle block pt (* r 0.75)))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (+ x (* r 0.6)) y 0.0))
          (setq c2 (vla-addcircle block pt2 (* r 0.75)))
          (vla-put-layer c2 "E-SLD-SYMBOLS")
         )
         ((or (= kind "meter") (= kind "evseCharger"))
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle block pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext block pt2 (* r 1.5) (if (= kind "meter") "M" "EV")))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "panel")
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x r) (- y r) (+ x r) (- y r) (+ x r) (+ y r) (- x r) (+ y r)))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
          (DrawSldWire layoutName x (- y (* r 0.7)) x (+ y (* r 0.7)))
         )
         ((= kind "upstreamRef")
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 2.2)) (- y (* r 0.8)) (+ x (* r 2.2)) (- y (* r 0.8)) (+ x (* r 2.2)) (+ y (* r 0.8)) (- x (* r 2.2)) (+ y (* r 0.8))))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
         (t ;; genericLoad and any unrecognized kind — small rectangle
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (+ y (* r 0.45)) (- x (* r 0.7)) (+ y (* r 0.45))))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
       )
     )
  )
  (princ)
)

;; Draws one straight SLD wire segment on the E-SLD-WIRES layer.
(defun DrawSldWire (layoutName x1 y1 x2 y2 / acadObj doc lay block pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline block pt1 pt2))
       (vla-put-layer lineObj "E-SLD-WIRES")
     )
  )
  (princ)
)

;; Small MTEXT label placed above/near an SLD symbol (equipment name, or the non-root "FED
;; FROM ... — SEE SHEET ..." stub) — kept on the same layer as the symbols it annotates.
(defun InsertSldLabel (layoutName x y text / acadObj doc lay block pt mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq mtextObj (vla-addmtext block pt 3.0 text))
       (vla-put-height mtextObj 0.09)
       (vla-put-layer mtextObj "E-SLD-SYMBOLS")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertAllSldDiagrams
;; Description: Auto-generated from each E-03.x sheet's Load Schedule panel/circuits — same
;;              tree the Single Line Diagram preview renders. Erases and rebuilds the E-SLD-*
;;              layers every run so the diagram always matches current project data.
;; ==========================================================================
(defun InsertAllSldDiagrams ()
  ;; --- E-03.1 ---
  (EnsureLayerExists "E-SLD-SYMBOLS" 5)
  (EnsureLayerExists "E-SLD-WIRES" 4)
  (PurgeLayerEntities "E-SLD-SYMBOLS")
  (PurgeLayerEntities "E-SLD-WIRES")
  (LogMsg "\n[SLD] Sheet E-03.1: placing 3 node(s)...")
  (DrawSldSymbolByKind "E-03.1" "transformer" 1.2500 21.5000 1)
  (InsertSldLabel "E-03.1" 1.2500 21.8500 "UTILITY TRANSFORMER")
  (DrawSldWire "E-03.1" 1.2500 21.5000 4.5000 21.5000)
  (DrawSldWire "E-03.1" 4.5000 21.5000 4.5000 21.5000)
  (DrawSldWire "E-03.1" 4.5000 21.5000 7.7500 21.5000)
  (DrawSldSymbolByKind "E-03.1" "meter" 7.7500 21.5000 1)
  (InsertSldLabel "E-03.1" 7.7500 21.8500 "UTILITY METER")
  (DrawSldWire "E-03.1" 7.7500 21.5000 11.0000 21.5000)
  (DrawSldWire "E-03.1" 11.0000 21.5000 11.0000 21.5000)
  (DrawSldWire "E-03.1" 11.0000 21.5000 14.2500 21.5000)
  (DrawSldSymbolByKind "E-03.1" "panel" 14.2500 21.5000 1)
  (InsertSldLabel "E-03.1" 14.2500 21.8500 "E-03.1 PANEL")
  (princ)
)

;; ==========================================================================
;; FUNCTION: CreateCustomViewport
;; Description: Creates a viewport of specified size and center in Paper Space
;;              and turns it on.
;; Arguments:   layoutName (STR) - Name of layout.
;;              centerX (REAL) - X-coordinate of viewport center.
;;              centerY (REAL) - Y-coordinate of viewport center.
;;              width (REAL) - Width of viewport.
;;              height (REAL) - Height of viewport.
;; Returns:     None
;; ==========================================================================
(defun CreateCustomViewport (layoutName centerX centerY width height / acadObj doc layouts lay block centerPt vport)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq centerPt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill centerPt (list centerX centerY 0.0))
  
  (princ (strcat "\nCreating custom viewport on layout: " layoutName))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq vport (vla-addpviewport block centerPt width height))
       (vla-put-viewporton vport :vlax-true)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetupLayoutViewport
;; Description: Checks if any viewport with ID > 1 exists. If none exist,
;;              deletes default viewports and creates the custom one.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun SetupLayoutViewport (layoutName / acadObj doc layouts lay block ename dxfNum)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbViewport")
      (progn
        (setq ename (vlax-vla-object->ename ent))
        (setq dxfNum (cdr (assoc 69 (entget ename))))
        (if (and dxfNum (> dxfNum 1))
          (progn
            (princ (strcat "\nDeleting viewport (No. " (itoa dxfNum) ") on layout: " layoutName))
            (vl-catch-all-apply 'vla-delete (list ent))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ZoomExtentsAllLayouts
;; Description: Switches to each layout in the list and zooms to extents to 
;;              beautifully fit the sheet in BricsCAD. Restores active tab to G-01.
;; Arguments:   lst (LIST) - List of layout name strings.
;; Returns:     None
;; ==========================================================================
(defun ZoomExtentsAllLayouts (lst / oldCmdEcho oldCtab pt1 pt2)
  (setq oldCmdEcho (getvar "CMDECHO"))
  (setvar "CMDECHO" 0)
  (setq oldCtab (getvar "CTAB"))
  
  (setq pt1 '(-1.59 24.87 0.0))
  (setq pt2 '(37.74 -1.4 0.0))
  
  (princ "\nFitting layout sheets to screen (Zoom Window)...")
  (foreach name lst
    (if (LayoutExists name)
      (progn
        (setvar "CTAB" name)
        (vl-catch-all-apply 'vl-cmdf (list "_.zoom" "_window" pt1 pt2))
        (SetupLayoutViewport name)
      )
    )
  )
  
  ;; Restore G-01 cover sheet as active
  (if (LayoutExists "G-01")
    (setvar "CTAB" "G-01")
    (if (LayoutExists oldCtab)
      (setvar "CTAB" oldCtab)
    )
  )
  (setvar "CMDECHO" oldCmdEcho)
  (princ)
)

;; ==========================================================================
;; FUNCTION: CreateLayouts
;; Description: Creates specified layouts and enforces their exact sequence 
;;              by configuring their ActiveX TabOrder property.
;; Arguments:   lst (LIST) - A list of layout name strings in desired order.
;; Returns:     None
;; ==========================================================================
(defun CreateLayouts (lst / acadObj doc layouts lay count)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  ;; TabOrder index starts at 1 for Paper Space (Model space is always index 0)
  (setq count 1)
  
  (foreach name lst
    (if (not (LayoutExists name))
      (progn
        (princ (strcat "\nCreating layout " name "..."))
        (setq lay (vla-add layouts name))
        ;; Assign precise TabOrder to enforce display sequence on layout bar
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
        (princ (strcat "\nLayout " name " created."))
      )
      (progn
        ;; If the layout already exists, retrieve it and adjust its TabOrder
        (princ (strcat "\nLayout " name " already exists. Preserving and ordering..."))
        (setq lay (GetLayout name))
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
      )
    )
    (setq count (1+ count))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureDrawingUnits
;; Description: Configures linear/angular formats, units, and imperial settings.
;; ==========================================================================
(defun ConfigureDrawingUnits ()
  (vl-catch-all-apply 'setvar (list "MEASUREMENT" 0)) ; Imperial
  (vl-catch-all-apply 'setvar (list "INSUNITS" 1))     ; Inches
  (vl-catch-all-apply 'setvar (list "LUNITS" 4))       ; Architectural
  (vl-catch-all-apply 'setvar (list "LUPREC" 4))       ; 1/16" precision
  (vl-catch-all-apply 'setvar (list "AUNITS" 0))       ; Decimal Degrees
  (vl-catch-all-apply 'setvar (list "AUPREC" 2))       ; 2 decimal places
  (vl-catch-all-apply 'setvar (list "LAYOUTCREATEVIEWPORT" 0)) ; Prevent BricsCAD from auto-creating viewports in layouts
  (princ "\nDrawing units configured: Inches (Architectural, 1/16\" precision).")
)

;; ==========================================================================
;; FUNCTION: Main
;; Description: Orchestrates the automation workflow by purging existing
;;              layouts and recreating the target list in the precise order.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun Main (/ targetLayouts oldError tempLay)
  ;; Reset the verification log so each run's report reflects only that run
  (setq *RunLog* '())

  ;; Save previous global error handler
  (setq oldError *error*)
  
  ;; Define custom local error handler to gracefully intercept issues
  (defun *error* (msg)
    (princ (strcat "\n[ERROR] Automation halted: " msg))
    ;; Restore previous error handler
    (setq *error* oldError)
    (princ)
  )
  
  (princ "\n==================================================")
  (princ "\nStarting CAD layout automation...")
  (princ "\n==================================================")
  
  ;; Configure units and measurement scale first
  (ConfigureDrawingUnits)
  
  ;; Set standard and custom Drawing Properties (DWGPROPS)
  (SetStandardDwgProp "Title" "")
  (SetStandardDwgProp "Subject" "EVCS DESIGN & SIZING")
  (SetStandardDwgProp "Author" "CAD AUTOMATION ENGINE")
  (SetStandardDwgProp "Comments" ", ,  ")
  (SetCustomDwgProp "EV Charger Name" "DUAL-PORT EVSE-240V")
  (SetCustomDwgProp "EV Charger Model" "CPF50-L18")
  (SetCustomDwgProp "Manufacturer" "CHARGEPOINT")
  (SetCustomDwgProp "Site Coordinates" "")
  
  ;; Define target layouts in the exact order requested
  (setq targetLayouts '(
    "G-01"
    "G-02"
    "A-01"
    "E-01"
    "E-02"
    "E-03"
    "E-03.1"
    "SS"
  ))
  
  ;; 1. Erase non-Model layouts
  (DeleteExistingLayouts)
  
  ;; 2. Construct layout structure in sequential order
  (CreateLayouts targetLayouts)
  
  ;; 3. Add layout-specific text titles/watermarks
  ;; (if (LayoutExists "G-01")
  ;;   (progn
  ;;     (AddTextToLayout "G-01" "COVER SHEET" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "G-01" "Scale: 1:1" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "G-02")
  ;;   (progn
  ;;     (AddTextToLayout "G-02" "GENERAL NOTES" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "G-02" "Scale: 1:1" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "A-01")
  ;;   (progn
  ;;     (AddTextToLayout "A-01" "SITE PLAN" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "A-01" "Scale: 1/4\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-01")
  ;;   (progn
  ;;     (AddTextToLayout "E-01" "ENLARGED SITE PLAN" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-01" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-02")
  ;;   (progn
  ;;     (AddTextToLayout "E-02" "MOUNTING DETAILS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-02" "Scale: 1/2\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03")
  ;;   (progn
  ;;     (AddTextToLayout "E-03" "ELECTRICAL DIAGRAM AND CALCULATIONS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03.1")
  ;;   (progn
  ;;     (AddTextToLayout "E-03.1" "VOLTAGE DROP AND CALCULATIONS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03.1" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "SS")
  ;;   (progn
  ;;     (AddTextToLayout "SS" "SPEC SHEETS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "SS" "Scale: 1/4\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; 4a. Title Block project information (G-01)
  

  ;; 3b. Insert Single Line Diagrams (E-03.x sheets) — direct paper-space, real project data
  (InsertAllSldDiagrams)

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (vl-catch-all-apply 'vla-delete (list tempLay))
  )
  
  ;; 6. Write the verification report (block imports, SLD placement, warnings from this run)
  (WriteVerificationReport)

  (princ "\n==================================================")
  (princ "\nAutomation complete.")
  (princ "\nType 'LAYOUTSSETUP' or 'MAIN' at any time to rerun.")
  (princ "\n==================================================")
  
  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:LAYOUTSSETUP & C:MAIN
;; Description: Registers command keywords within the BricsCAD session.
;; ==========================================================================
(defun c:LayoutsSetup ()
  (Main)
  (princ)
)

(defun c:Main ()
  (Main)
  (princ)
)

(defun c:RL ()
  (load "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main 1/bricscad-autolisp-workspace-main/generate_sheets.lsp")
  (princ "\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\n[SUCCESS] layout-manager.lsp loaded successfully.")
(princ "\nType 'LAYOUTSSETUP' or 'MAIN' to execute drawing automation.")
(princ)
