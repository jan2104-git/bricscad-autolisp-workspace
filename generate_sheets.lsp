;; ==========================================================================
;; BricsCAD AutoLISP Layout Automation Engine - Phase 1
;; File: layout-manager.lsp
;; Description: Prepares drawing layout structure by removing existing paper 
;;              space layouts and creating a fresh, ordered list of layouts.
;; Compatibility: Fully compatible with BricsCAD V20+ and AutoCAD
;; Written by: Google AI Studio CAD Specialist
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
(defun AddTextToLayout (layoutName textString x y height / acadObj doc layouts lay block pt txt targetHeight)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (if (and height (> height 0.0))
    (setq targetHeight height)
    (setq targetHeight 0.125)
  )
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt 0.0 textString))
       (vla-put-stylename txt "Notes")
       (vla-put-height txt targetHeight)
       ;; Center-align MText to coordinate point (justification middle center)
       (vla-put-attachmentpoint txt 5) ; 5 = acAttachmentPointMiddleCenter
       (vla-put-insertionpoint txt pt)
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
         ("E-03" "ELECTRICAL DAIGRAM AND CALCULATIONS")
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
       
       ;; Create MText object: width = 10.0
       (setq mtextObj (vla-addmtext block ptSafearray 10.0 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.125)
       (vla-put-width mtextObj 10.0)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawPlaceholderRect
;; Description: Draws a placeholder boundary rectangle on a layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1 (REAL) - Lower-left corner coordinates.
;;              x2, y2 (REAL) - Upper-right corner coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawPlaceholderRect (layoutName x1 y1 x2 y2 / acadObj doc layouts lay block pts ptArray pline)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nDrawing placeholder rectangle on layout: " layoutName))
  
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
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers / acadObj doc layouts lay block pt tableObj i r)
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
  (setq f (open "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/block_props.txt" "w"))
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
  (cond
    ((= name "G-01")
     (setq tbRef (InsertBlockAt layoutName "TITLE BLOCK" 5.8750 21.1250 1.0000))
     (if tbRef
       (vl-catch-all-apply 'vla-put-XScaleFactor (list tbRef 0.8264))
     )
     (InsertSheetCatalogTable layoutName)
     (DrawPlaceholderRect layoutName 0.3750 0.3750 5.8750 21.1250)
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
         (vla-SetText infoTable 9 1 "CPF50")
         (vla-SetText infoTable 10 0 "EV CHARGER MODEL")
         (vla-SetText infoTable 10 1 "EV-9000")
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
     (setq h2 (GetTableHeightOrFallback layoutName 25.0625 y2 5.3750))
     
     (setq y3 (- y2 h2))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y3))
       (InsertCustomTableAt layoutName "{\\fArial|b1;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 5.6250 8 2 (list 2.96875 4.09375) (list "{\\fArial|b1;PROJECT SCOPE}" "{\\fArial|b1;DETAILS}"))
     )
     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))
     
     ;; Populate PROJECT SCOPE OF WORK table dynamic rows
     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))
     (if scopeTable
       (progn
         (vla-SetText scopeTable 2 0 "")
         (vla-SetText scopeTable 2 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 2 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 2 1 4))
         (vla-SetText scopeTable 3 0 "")
         (vla-SetText scopeTable 3 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 3 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 3 1 4))
         (vla-SetText scopeTable 4 0 "")
         (vla-SetText scopeTable 4 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 4 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 4 1 4))
         (vla-SetText scopeTable 5 0 "")
         (vla-SetText scopeTable 5 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 5 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 5 1 4))
         (vla-SetText scopeTable 6 0 "")
         (vla-SetText scopeTable 6 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 6 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 6 1 4))
         (vla-SetText scopeTable 7 0 "")
         (vla-SetText scopeTable 7 1 "")
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 7 0 4))
         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable 7 1 4))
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
     ;; Insert Template Block
     (InsertBlockAt layoutName "TEMPLATE BLOCK" 32.1250 23.6250 1.0000)
     ;; -----------------------------------------------------------------------------------
     ;; MLeader: EVCS Location label in Vicinity Map detail area
     (InsertMLeaderAt layoutName 28.5625 3.3125 29.2000 3.9000 "PROPOSED EVCS LOCATION")
    )
    ((= name "E-01")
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
     (InsertBlockAt layoutName "Calculation_2023" 0.0000 0.0000 1.0000)
     (InsertBlockAt layoutName "Calculation_2020" 0.0000 0.0000 1.0000)
     (InsertBlockAt layoutName "calculation_2017" 0.0000 0.0000 1.0000)
     (InsertConduitTable layoutName (list 10.2200 7.7138 0.0) '(("C-10" "1 1/2\" EMT" "MSB-1" "EVSE-3" "1#3 AWG CU" "NONE")
      ("-" "-" "-" "-" "-" "-")
      ("-" "-" "-" "-" "-" "-")
      ("-" "-" "-" "-" "-" "-")
      ("-" "-" "-" "-" "-" "-")
      ("-" "-" "-" "-" "-" "-")))
     (InsertWireCalculation layoutName (list 0.5000 7.7000 0.0) (strcat "WIRE SIZING (TAG C-10):" "\n"
      "" "\n"
      "NO. OF PARALLEL FEEDERS: 1" "\n"
      "MAX AC OUTPUT CURRENT = 100 / 1 = 100 A" "\n"
      "" "\n"
      "ADJUSTED CONDUCTOR AMPACITY =" "\n"
      "(HIGH TEMP) [PER TABLE 310.15(B)(1)(1)]" "\n"
      "× (CONDUIT FILL) [PER TABLE 310.15(C)(1)]" "\n"
      "× (CONDUCTOR AMPACITY) [PER TABLE 310.16]" "\n"
      "= 0.91 × 1.00 × 115 A = 104.65 A" "\n"
      "" "\n"
      "TERMINAL RATING," "\n"
      "[PER 110.14(C)] – 3 AWG , 75°C RATED = 100 A" "\n"
      "" "\n"
      "100 A ≥ 100 A," "\n"
      "SO THE TERMINAL RATING GOVERNS" "\n"
      "" "\n"
      "ALSO, 104.65 A ≥ 100 A," "\n"
      "AND 3 AWG IS SUFFICIENT"))
    )
    ((= name "E-03.1")
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 -0.0480 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 23.6525 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 15.8619 1.0000)
    )
    ((or (= name "SS") (= name "SS-01") (= name "SS"))
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 23.6525 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 0.2847 1.0000)
     (InsertBlockAt layoutName "Ref point" 0.3541 10.3538 1.0000)
    )
  )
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
  (SetCustomDwgProp "EV Charger Name" "CPF50")
  (SetCustomDwgProp "EV Charger Model" "EV-9000")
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
  ;;     (AddTextToLayout "E-01" "Scale: 3/32\" = 1'-0\"" 18.0 10.0 0.8)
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
  ;;     (AddTextToLayout "E-03" "ELECTRICAL DAIGRAM AND CALCULATIONS" 18.0 12.0 1.5)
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
  ; (Title Block text: fill in Project Info tab)
  
  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (vl-catch-all-apply 'vla-delete (list tempLay))
  )
  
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
  (load "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/generate_sheets.lsp")
  (princ "\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\n[SUCCESS] layout-manager.lsp loaded successfully.")
(princ "\nType 'LAYOUTSSETUP' or 'MAIN' to execute drawing automation.")
(princ)
