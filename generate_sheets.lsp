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
;; Description: Sets or updates a custom property (Drawing Properties > Custom tab).
;;              NOTE: SummaryInfo has no SetCustomProperty/AddCustomProperty methods —
;;              the real ActiveX API is AddCustomInfo (new key) and GetCustomByIndex /
;;              SetCustomByIndex (existing key, found by scanning NumCustomInfo entries).
;; Arguments:   key (STR) - Name of the custom property.
;;              val (STR) - Value of the custom property.
;; Returns:     None
;; ==========================================================================
(defun SetCustomDwgProp (key val / acadObj doc sumInfo count i foundIdx nameVar valVar vName)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq foundIdx -1)
  (setq count (vl-catch-all-apply 'vla-get-NumCustomInfo (list sumInfo)))
  (if (not (vl-catch-all-error-p count))
    (progn
      (setq i 0)
      (while (< i count)
        (setq nameVar (vlax-make-variant "" vlax-vbString))
        (setq valVar (vlax-make-variant "" vlax-vbString))
        (vl-catch-all-apply 'vla-GetCustomByIndex (list sumInfo i nameVar valVar))
        (setq vName (vl-catch-all-apply 'vlax-variant-value (list nameVar)))
        (if (and (not (vl-catch-all-error-p vName)) vName (= (strcase vName) (strcase key)))
          (setq foundIdx i)
        )
        (setq i (1+ i))
      )
    )
  )
  (if (>= foundIdx 0)
    (vl-catch-all-apply 'vla-SetCustomByIndex (list sumInfo foundIdx key val))
    (vl-catch-all-apply 'vla-AddCustomInfo (list sumInfo key val))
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
(defun SetStandardDwgProp (propName val / acadObj doc sumInfo result)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq result
    (cond
      ((= (strcase propName) "TITLE") (vl-catch-all-apply 'vla-put-Title (list sumInfo val)))
      ((= (strcase propName) "AUTHOR") (vl-catch-all-apply 'vla-put-Author (list sumInfo val)))
      ((= (strcase propName) "SUBJECT") (vl-catch-all-apply 'vla-put-Subject (list sumInfo val)))
      ((= (strcase propName) "KEYWORDS") (vl-catch-all-apply 'vla-put-Keywords (list sumInfo val)))
      ((= (strcase propName) "COMMENTS") (vl-catch-all-apply 'vla-put-Comments (list sumInfo val)))
    )
  )
  (if (vl-catch-all-error-p result)
    (LogMsg (strcat "\n[DWGPROPS] FAILED to set " propName ": " (vl-catch-all-error-message result)))
  )
  (princ)
)

;; ==========================================================================
;; VERIFICATION REPORT — collects status lines from the higher-risk/newer generation steps
;; (block library imports, table row writes) as MAIN runs, then writes them to
;; verification_report.txt next to the drawing. Lets you scan one file for what happened instead
;; of eyeballing every sheet after each run.
;; ==========================================================================
(setq *RunLog* '())

(defun LogMsg (msg / )
  (setq *RunLog* (cons msg *RunLog*))
  (princ msg)
  (princ)
)

;; Creates a layer (if it doesn't already exist) with the given color index — used to keep SLD
;; symbols/wires on their own layers (E-SLD-SYMBOLS/E-SLD-WIRES).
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

;; Erases every entity on the given layer, across every layout AND model space (Layouts
;; includes a "Model" entry whose .Block is ModelSpace) — run before redrawing the SLD so a
;; regenerate never leaves stale/duplicate symbols or wires behind.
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

;; ==========================================================================
;; MODEL-SPACE EQUIPMENT SLD — draws the manual Equipment Details graph (E-03's sldEquipment,
;; kind + connectedToId) directly into ModelSpace, once per drawing (model space is shared
;; across every sheet, unlike paper space).
;; ==========================================================================

;; Builds a 3D point safearray — tiny helper used throughout the bbox-aware placement code
;; below to cut down on repetition.
(defun Pt3 (x y / pt)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  pt
)

;; Drops a small visible marker (X-shaped POINT with PDMODE 3) at a computed connection
;; coordinate — a debugging aid so a declared endpoint's math can be visually checked against
;; where the real block geometry actually ends up, independent of whether the block itself
;; imported correctly.
(defun MarkSldPoint (x y / acadObj doc space pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (vl-catch-all-apply '(lambda () (setvar "PDMODE" 3)))
  (vl-catch-all-apply '(lambda () (setvar "PDSIZE" 6)))
  (setq pt (vlax-3d-point (list x y 0.0)))
  (vl-catch-all-apply '(lambda () (vla-addpoint space pt)))
  (princ)
)

;; Queries an inserted entity's REAL model-space bounding box (min/max corners) — the whole
;; point of the node-touching system below: instead of guessing a block's size ahead of time,
;; ask BricsCAD for its actual size after insertion, so spacing/overlap and where the next
;; child attaches are both driven by real geometry.
(defun GetEntityBBox (ent / vlaObj minPt maxPt minList maxList result)
  (setq result nil)
  (if ent
    (vl-catch-all-apply
      '(lambda ()
         (setq vlaObj (vlax-ename->vla-object ent))
         (vla-GetBoundingBox vlaObj 'minPt 'maxPt)
         (setq minList (vlax-safearray->list (vlax-variant-value minPt)))
         (setq maxList (vlax-safearray->list (vlax-variant-value maxPt)))
         (setq result (list (car minList) (cadr minList) (car maxList) (cadr maxList))) ; (minX minY maxX maxY)
       )
    )
  )
  result
)

;; Per-run cache of each placed node's real bbox, keyed by its Equipment Details node id — reset
;; at the start of InsertEquipmentSldDiagram. A child looks up its parent's entry here to find
;; the exact point to touch.
(setq *SldNodeBBox* '())

(defun GetSldNodeBBox (nodeId / entry)
  (setq entry (assoc nodeId *SldNodeBBox*))
  (if entry (cdr entry) nil)
)

(defun StoreSldNodeBBox (nodeId bbox)
  (setq *SldNodeBBox* (cons (cons nodeId bbox) *SldNodeBBox*))
  (princ)
)

;; Inserts an already-available block by name into ModelSpace at (x,y) and returns the new
;; block reference (or nil on failure) — no logging/property-setting here, that's the caller's
;; job once it knows the entity's real position after the bbox-touch adjustment.
(defun InsertEquipmentSldBlockRefRaw (blockName x y scale / acadObj doc space blockRef)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq blockRef nil)
  (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock space (Pt3 x y) blockName scale scale scale 0.0))))
  (if blockRef (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS")))
  blockRef
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldNode
;; Description: Places ONE equipment node so it directly touches its parent — no connecting
;;              wire at all. If parentId names an already-placed node, this node's real TOP
;;              edge is moved to land exactly on the parent's real BOTTOM edge (offsetX shifts
;;              it left/right off the parent's center, e.g. to fan out multiple children so
;;              they don't overlap each other). Root nodes (no parent) start at (offsetX, rootY).
;;              Blocks get their exact size via GetEntityBBox after insertion; a placeholder
;;              shape (kind with no sldSymbols.json symbol) uses an analytic size instead since
;;              we drew its geometry ourselves and already know it.
;; Arguments:   nodeId/kind/blockName/scale/propValue/labelText (STR/REAL),
;;              offsetX (REAL) - horizontal shift off the parent's center (or absolute X for a
;;              root), parentId (STR or "") - nodeId of the upstream node this touches,
;;              rootY (REAL) - top-anchor Y for a root node.
;; ==========================================================================
;; hasInput/hasOutput (T or nil) gate whether inputDx/inputDy/outputDx/outputDy are real declared
;; endpoint offsets (from sldBlocks.json, measured in each block's own Block Editor) or just
;; unused placeholders — when a declared value isn't available for a kind, this transparently
;; falls back to the bounding-box-touch behavior instead.
;; ==========================================================================
;; FUNCTION: DefineWebSldBlock
;; Description: (Re)builds block definition blockName from an sldSymbols.json symbol (sldBlocks.json
;;              source "web") — polylines, lines, circles (+ solid fill), arcs, text and attribute
;;              definitions, on layer 0. An existing definition is emptied and redrawn so symbol edits
;;              reach the drawing; inserts are recreated by the SLD run anyway.
;; Arguments:   blockName (STR), def = (list shapes attdefs) — see webSldBlockLisp in lispGenerator.ts.
;; ==========================================================================
;; T when linetype ltName exists — created from sldSymbols.json linetypes when missing (dashes in
;; inches: + dash, - gap, 0 dot), same entmake approach as EnsureMarkupLinetype.
(defun EnsureSldLinetype (ltName / defs d)
  (setq defs (list (list "DASHED" "Dashed __ __ __" (list 0.12 -0.06)) (list "HIDDEN" "Hidden _ _ _ _" (list 0.06 -0.03)) (list "CENTER" "Center ____ _ ____" (list 0.24 -0.04 0.04 -0.04)) (list "PHANTOM" "Phantom ____ _ _ ____" (list 0.24 -0.04 0.04 -0.04 0.04 -0.04)) (list "DOT" "Dot . . . ." (list 0 -0.04))))
  (if (and (not (tblsearch "LTYPE" ltName)) (setq d (assoc (strcase ltName) defs)))
    (entmake (append
      (list '(0 . "LTYPE") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLinetypeTableRecord")
            (cons 2 (car d)) '(70 . 0) (cons 3 (cadr d)) '(72 . 65)
            (cons 73 (length (caddr d)))
            (cons 40 (apply '+ (mapcar 'abs (caddr d)))))
      (apply 'append (mapcar '(lambda (x) (list (cons 49 x) '(74 . 0))) (caddr d)))))
  )
  (if (tblsearch "LTYPE" ltName) T nil)
)

(defun DefineWebSldBlock (blockName def / doc blocks blk old sh ent pts flat arr pt a h loop props)
  (EnsureTextStyleNotes)
  (setq doc (vla-get-activedocument (vlax-get-acad-object))
        blocks (vla-get-blocks doc))
  (if (BlockExists blockName)
    (progn
      (setq blk (vla-item blocks blockName) old nil)
      (vlax-for ent blk (setq old (cons ent old)))
      (foreach ent old (vl-catch-all-apply 'vla-delete (list ent)))
    )
    (setq blk (vla-add blocks (vlax-3d-point 0.0 0.0 0.0) blockName))
  )
  (foreach sh (car def)
    (setq ent nil)
    (vl-catch-all-apply
      '(lambda ()
         (cond
           ((= (car sh) "L")
             (setq ent (vla-AddLine blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (vlax-3d-point (nth 3 sh) (nth 4 sh) 0.0))))
           ((= (car sh) "P")
             (setq flat nil pts (nth 2 sh))
             (while pts (setq flat (append flat (list (car pts) (cadr pts))) pts (cddr pts)))
             (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
             (vlax-safearray-fill arr flat)
             (setq ent (vla-AddLightWeightPolyline blk arr))
             (if (nth 1 sh) (vla-put-Closed ent :vlax-true))
             ;; Arc segments: bulge per vertex (tan(sweep/4), + = counter-clockwise).
             (setq a 0)
             (foreach b (nth 3 sh)
               (if (/= b 0.0) (vl-catch-all-apply 'vla-SetBulge (list ent a b)))
               (setq a (1+ a))))
           ((= (car sh) "C")
             (setq ent (vla-AddCircle blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (nth 3 sh))))
           ((= (car sh) "A")
             (setq ent (vla-AddArc blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (nth 3 sh)
                         (* pi (/ (nth 4 sh) 180.0)) (* pi (/ (nth 5 sh) 180.0)))))
           ((= (car sh) "T")
             (setq pt (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0)
                   ent (vla-AddText blk (nth 4 sh) pt (nth 3 sh)))
             (vl-catch-all-apply 'vla-put-StyleName (list ent "Notes"))
             (if (not (nth 5 sh)) (progn (vla-put-Alignment ent 1) (vla-put-TextAlignmentPoint ent pt))) ; 1 = center
             (if (/= (nth 6 sh) 0.0) (vla-put-Rotation ent (* pi (/ (nth 6 sh) 180.0)))))
         )
         (if ent
           (progn
             (vla-put-Layer ent "0")
             ;; Last item = (color fill linetype)
             (setq props (last sh))
             (if (car props) (vla-put-Color ent (car props)))
             (if (and (caddr props) (EnsureSldLinetype (caddr props)))
               (vl-catch-all-apply 'vla-put-Linetype (list ent (caddr props))))
             ;; Solid fill (circles, closed polylines): SOLID hatch bounded by the shape.
             (if (and (cadr props) (member (car sh) '("C" "P")))
               (progn
                 (setq h (vla-AddHatch blk 1 "SOLID" :vlax-true))
                 (setq loop (vlax-make-safearray vlax-vbObject '(0 . 0)))
                 (vlax-safearray-fill loop (list ent))
                 (vla-AppendOuterLoop h loop)
                 (vla-Evaluate h)
                 (vla-put-Layer h "0")
                 (vla-put-Color h (cadr props))))
           )
         )
       )
    )
  )
  ;; Attribute definitions: (tag x y h default left rotation)
  (foreach a (cadr def)
    (vl-catch-all-apply
      '(lambda ()
         (setq pt (vlax-3d-point (nth 1 a) (nth 2 a) 0.0)
               ent (vla-AddAttribute blk (nth 3 a) 0 (car a) pt (car a) (nth 4 a)))
         (vl-catch-all-apply 'vla-put-StyleName (list ent "Notes"))
         (if (not (nth 5 a)) (progn (vla-put-Alignment ent 1) (vla-put-TextAlignmentPoint ent pt)))
         (if (/= (nth 6 a) 0.0) (vla-put-Rotation ent (* pi (/ (nth 6 a) 180.0))))
         (vla-put-Layer ent "0")
       )
    )
  )
  (LogMsg (strcat "\n[SLD-EQ] Defined web block '" blockName "'."))
  (princ)
)

;; Sheet SLD (InsertSheetSld): insert blockName on layoutName's paper space at x,y, uniform scale,
;; then fill its attributes from attrs = (list (cons TAG value) ...).
(defun InsertSheetSldBlock (layoutName blockName x y scale attrs / ref att pair)
  (setq ref (vla-InsertBlock (vla-get-block (GetLayout layoutName)) (vlax-3d-point x y 0.0) blockName scale scale scale 0.0))
  (vla-put-Layer ref "E-SLD-SYMBOLS")
  (if (= (vla-get-HasAttributes ref) :vlax-true)
    (foreach att (vlax-invoke ref 'GetAttributes)
      (if (setq pair (assoc (strcase (vla-get-TagString att)) attrs))
        (vla-put-TextString att (cdr pair)))
      (vla-put-Layer att "E-SLD-TEXT")
    )
  )
  ref
)

;; Sheet SLD feeder wire: open polyline through (x y x y ...) on the wires layer.
(defun DrawSheetSldWire (layoutName coords / arr pl)
  (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length coords)))))
  (vlax-safearray-fill arr coords)
  (setq pl (vla-AddLightWeightPolyline (vla-get-block (GetLayout layoutName)) arr))
  (vla-put-Layer pl "E-SLD-WIRES")
  pl
)

;; Sheet SLD circled wire tag: circle radius r at x,y with centered text height h.
(defun DrawSheetSldTag (layoutName x y r h txt / blk c t0 pt)
  (setq blk (vla-get-block (GetLayout layoutName)))
  (setq c (vla-AddCircle blk (vlax-3d-point x y 0.0) r))
  (vla-put-Layer c "E-SLD-WIRES")
  (setq pt (vlax-3d-point x (- y (/ h 2.0)) 0.0)
        t0 (vla-AddText blk txt pt h))
  (vla-put-Alignment t0 1)
  (vla-put-TextAlignmentPoint t0 pt)
  (vla-put-Layer t0 "E-SLD-TEXT")
  t0
)

(defun InsertEquipmentSldNode (nodeId kind blockName offsetX parentId rootY scale propValue labelText
                                hasInput inputDx inputDy hasOutput outputDx outputDy attrPairs
                                / parentEntry parentOutX parentOutY px py blockRef effectiveName bbox shiftY r labelY finalX finalY declOutX declOutY exactMath)
  (setq parentEntry (if (and parentId (/= parentId "")) (GetSldNodeBBox parentId) nil))
  (setq exactMath nil)
  (if parentEntry
    (progn
      ;; Parent's real attachment point: its own declared output point if it has one, else the
      ;; center of its measured bounding-box bottom edge.
      (if (and (nth 4 parentEntry) (nth 5 parentEntry))
        (progn (setq parentOutX (nth 4 parentEntry)) (setq parentOutY (nth 5 parentEntry)))
        (progn (setq parentOutX (/ (+ (nth 0 parentEntry) (nth 2 parentEntry)) 2.0)) (setq parentOutY (nth 1 parentEntry)))
      )
      (if hasInput
        (progn
          ;; Exact math: this node's insertion point = parent's real terminal minus this node's
          ;; own declared offset to ITS terminal — no bbox measurement needed to find the spot.
          (setq px (- parentOutX inputDx))
          (setq py (- parentOutY inputDy))
          (setq exactMath T)
          ;; Debug marker at the parent's real terminal — this node's own terminal (px+inputDx,
          ;; py+inputDy) should land exactly on top of it once inserted; if the block ends up
          ;; visually offset from this marker, the block's INSERTION BASE POINT (not this math)
          ;; is the problem — see the [SLD-EQ] ENDPOINT-CHECK log line this call also prints.
          (MarkSldPoint parentOutX parentOutY)
          (LogMsg (strcat "\n[SLD-EQ] ENDPOINT-CHECK: '" nodeId "' parent terminal=(" (rtos parentOutX 2 4) "," (rtos parentOutY 2 4) ") -> insertion=(" (rtos px 2 4) "," (rtos py 2 4) ")."))
        )
        (progn
          (setq px (+ parentOutX offsetX)) ; fan-out offset from parent's real center
          (setq py parentOutY)              ; this node's top edge lands on parent's real bottom edge
        )
      )
    )
    (progn
      (setq px offsetX)
      (setq py rootY)
    )
  )

  (setq blockRef nil)
  (setq effectiveName blockName)
  (cond
    ((and blockName (/= blockName ""))
     (if (BlockExists blockName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw blockName px py scale))
       (LogMsg (strcat "\n[SLD-EQ] SKIPPED: Block '" blockName "' not defined — insert skipped."))
     )
    )
  )

  (setq finalX px)
  (setq finalY py)

  (if blockRef
    (progn
      (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
      ;; Only auto-shift to touch a GUESSED bbox edge when this node's own position wasn't
      ;; already exact — an exact declared-endpoint position is correct as inserted.
      (if (and bbox (not exactMath) parentEntry)
        (progn
          (setq shiftY (- py (nth 3 bbox)))
          (if (> (abs shiftY) 0.0001)
            (progn
              (vl-catch-all-apply 'vla-Move (list blockRef (Pt3 px (nth 3 bbox)) (Pt3 px py)))
              (setq finalY py)
            )
          )
          (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
        )
      )
      (LogMsg (strcat "\n[SLD-EQ] OK: '" effectiveName "' placed for " nodeId
                      (cond (exactMath " (exact declared endpoint).") (parentEntry " (touching parent's bbox).") (t "."))))
      (if (and propValue (/= propValue ""))
        (vl-catch-all-apply '(lambda () (SetDynamicBlockPropertyAuto (vlax-vla-object->ename blockRef) propValue)))
      )
      (if attrPairs (SetBlockAttributeTexts blockRef attrPairs))
    )
    (progn
      ;; No block (kind has no symbol, or its definition failed) — draw the placeholder shape, sized
      ;; analytically (we drew it, no bbox query needed) so its top edge also lands at (px, py)
      ;; when following a parent via the bbox-touch fallback.
      (setq r (* 0.6 scale))
      (if (and parentEntry (not exactMath))
        (progn
          (DrawEquipmentSldSymbolByKind kind px (- py r) scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 2.0)) (+ px (* r 2.5)) py))
        )
        (progn
          (DrawEquipmentSldSymbolByKind kind px py scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 1.0)) (+ px (* r 2.5)) (+ py (* r 1.0))))
        )
      )
    )
  )

  ;; Store this node's real bbox + its own declared world-attachment point (if it has one) —
  ;; whichever a CHILD of this node will read back as "parentEntry" above.
  (setq declOutX (if hasOutput (+ finalX outputDx) nil))
  (setq declOutY (if hasOutput (+ finalY outputDy) nil))
  (if bbox (StoreSldNodeBBox nodeId (list (nth 0 bbox) (nth 1 bbox) (nth 2 bbox) (nth 3 bbox) declOutX declOutY)))

  (setq labelY (if bbox (- (nth 1 bbox) 0.3) (- py 1.0)))
  (if (and labelText (/= labelText "")) (InsertEquipmentSldLabel px labelY labelText))
  (princ)
)

;; Placeholder geometry (no block configured for that kind) — circles/rectangles/mtext letters,
;; the same shape set used elsewhere in this file for other schematic symbols.
(defun DrawEquipmentSldSymbolByKind (kind x y scale / acadObj doc space r pt pt2 c1 c2 pline ptArray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq r (* 0.15 scale))
  (vl-catch-all-apply
    '(lambda ()
       (cond
         ((or (= kind "transformer") (= kind "stepUpTransformer") (= kind "stepDownTransformer"))
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list (- x (* r 0.6)) y 0.0))
          (setq c1 (vla-addcircle space pt (* r 0.75)))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (+ x (* r 0.6)) y 0.0))
          (setq c2 (vla-addcircle space pt2 (* r 0.75)))
          (vla-put-layer c2 "E-SLD-SYMBOLS")
         )
         ((= kind "evCharger")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "EV"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "utilityMeter")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "M"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "ctCabinet")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.7)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "CT"))
          (vla-put-height mtextObj (* r 0.55))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "acDisconnect")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "D"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((or (= kind "panel") (= kind "subPanel"))
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x r) (- y r) (+ x r) (- y r) (+ x r) (+ y r) (- x r) (+ y r)))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
          (DrawEquipmentSldWire x (- y (* r 0.7)) x (+ y (* r 0.7)))
         )
         (t
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (+ y (* r 0.45)) (- x (* r 0.7)) (+ y (* r 0.45))))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
       )
     )
  )
  (princ)
)

(defun DrawEquipmentSldWire (x1 y1 x2 y2 / acadObj doc space pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline space pt1 pt2))
       (vla-put-layer lineObj "E-SLD-WIRES")
     )
  )
  (princ)
)

(defun InsertEquipmentSldLabel (x y text / acadObj doc space pt mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq mtextObj (vla-addmtext space pt 3.0 text))
       (vla-put-height mtextObj 0.15)
       (vla-put-layer mtextObj "E-SLD-SYMBOLS")
     )
  )
  (princ)
)

;; Creates ONE paper-space viewport on layoutName framing the model-space area centered at
;; (centerX, centerY) with the given model-space view height. Activates the viewport (MSpace) to
;; zoom/center it — there's no reliable ActiveX property pair for "model-space look-at point"
;; across BricsCAD versions, so this uses the command line for that one step, wrapped
;; defensively so a prompt-sequence mismatch can't halt the rest of the automation.
(defun CreateEquipmentSldViewport (layoutName centerX centerY viewHeight vpX vpY vpWidth vpHeight / acadObj doc lay pviewport oldCtab pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if (not lay)
    (LogMsg (strcat "\n[SLD-EQ] SKIPPED: Sheet '" layoutName "' not found — viewport not created."))
    (progn
      (setq oldCtab (getvar "CTAB"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
           (vlax-safearray-fill pt (list vpX vpY 0.0))
           (setq pviewport (vla-AddPViewport (vla-get-block lay) pt vpWidth vpHeight))
           (vla-put-layer pviewport "E-SLD-VIEWPORT")
           (vla-Display pviewport :vlax-true)
           (vla-put-MSpace doc :vlax-true)
           (vla-put-ActivePViewport lay pviewport)
           (command "_.zoom" "_center" (strcat (rtos centerX 2 4) "," (rtos centerY 2 4) ",0") (rtos viewHeight 2 4))
           (vla-put-MSpace doc :vlax-false)
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (if pviewport
        (LogMsg (strcat "\n[SLD-EQ] OK: Created viewport on " layoutName " framing the model-space SLD."))
        (LogMsg (strcat "\n[SLD-EQ] FAILED: Could not create viewport on " layoutName "."))
      )
    )
  )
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
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay deleteResult layoutBlock entsToErase ent)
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
  
  ;; Delete all other layouts — if a layout can't be deleted (e.g. it's the ACTIVE tab in
  ;; BricsCAD when MAIN runs, which some CAD builds refuse to delete despite tempLay being made
  ;; active above), fall back to erasing every entity inside it directly, so stale content from a
  ;; previous run (like an old MTEXT block at its old coordinate) never survives a regenerate —
  ;; only the layout TAB itself would remain, and CreateLayouts repopulates it fresh either way.
  (foreach lay layoutsToDelete
    (princ (strcat "\nDeleting layout: " (vla-get-name lay) "..."))
    (setq deleteResult (vl-catch-all-apply 'vla-delete (list lay)))
    (if (vl-catch-all-error-p deleteResult)
      (progn
        (LogMsg (strcat "\n[LAYOUT] WARNING: Could not delete layout '" (vla-get-name lay) "' (" (vl-catch-all-error-message deleteResult) ") — erasing its contents directly instead."))
        (vl-catch-all-apply
          '(lambda ()
             (setq layoutBlock (vla-get-block lay))
             (setq entsToErase '())
             (vlax-for ent layoutBlock (setq entsToErase (cons ent entsToErase)))
             (foreach ent entsToErase (vl-catch-all-apply 'vla-delete (list ent)))
           )
        )
      )
    )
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
      
      ;; 1. Set Printer / Plotter configuration (try primary config, fallback to secondary)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "DWG To PDF.pc3")))
        (vl-catch-all-apply 'vla-put-configname (list lay "Print As PDF.pc3"))
      )

      ;; 2. Set Paper size
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "ARCH_full_bleed_D_(36.00_x_24.00_Inches)"))

      ;; 3. Set Paper units (0 = Inches, 1 = Millimeters)
      (vl-catch-all-apply 'vla-put-paperunits (list lay 0))

      ;; 4. Set Drawing orientation (0/1/2/3 = 0/90/180/270 degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay 0))

      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))

      ;; 6. Set Plot scale to custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay 1 1))

      ;; 7. Set Plot offset
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(0 0))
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
  
  ;; Clamp X and Y coordinates to stay inside sheet border (0.625 to 31.500 for X, 0.625 to 23.625 (top border) for Y)
  (setq clampedX (max 0.625 (min 31.500 x)))
  (setq clampedY (max 0.625 (min 23.625 y)))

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
  (setq *LastAddedText* txt) ; lets a caller restyle it (see StyleMText)
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddStackedTextToLayout
;; Description: Top-left MTEXT at (x, *G02StackY*), then moves *G02StackY* to just below the
;;              text's real bottom edge plus gap, so the next call stacks under it.
;; ==========================================================================
(defun AddStackedTextToLayout (layoutName textString x height width lineSpacing gap / block pt txt minPt maxPt)
  (EnsureTextStyleNotes)
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x *G02StackY* 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt width textString))
       (vl-catch-all-apply 'vla-put-stylename (list txt "Notes"))
       (vla-put-height txt height)
       (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
       (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
       (vla-put-attachmentpoint txt 1)
       (vla-put-insertionpoint txt pt)
       (vla-GetBoundingBox txt 'minPt 'maxPt)
       (setq *G02StackY* (- (cadr (vlax-safearray->list minPt)) gap))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddNumberedNotesToLayout
;; Description: Numbered notes as two top-left MTEXTs per item — the label ("1." / "a.") and the
;;              note text in its own narrower column — so wrapped lines stay aligned under the
;;              text (BricsCAD ignores MTEXT \pxi hanging indents). Items stack top to bottom from
;;              y, each starting itemGap below the previous text's real bottom edge.
;; Arguments:   items (LIST of (label text level)), level 0 = numbered, 1 = lettered sub-item;
;;              x = box left edge, y = top of the first item, boxWidth, height, lineSpacing;
;;              cols = (numberX textX subNumberX subTextX rightMargin), inches from x.
;; ==========================================================================
(defun AddNumberedNotesToLayout (layoutName items x y boxWidth height lineSpacing cols itemGap / block yCur item nx tx lblTxt bodyTxt minPt maxPt)
  (EnsureTextStyleNotes)
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq yCur y)
  (foreach item items
    (if (= (caddr item) 1)
      (setq nx (+ x (nth 2 cols)) tx (+ x (nth 3 cols)))
      (setq nx (+ x (nth 0 cols)) tx (+ x (nth 1 cols)))
    )
    (vl-catch-all-apply
      '(lambda ()
         (setq lblTxt (AddNoteMText block nx yCur (- tx nx) (car item) height lineSpacing))
         (setq bodyTxt (AddNoteMText block tx yCur (- (+ x boxWidth) (nth 4 cols) tx) (cadr item) height lineSpacing))
         (vla-GetBoundingBox bodyTxt 'minPt 'maxPt)
         (setq yCur (- (cadr (vlax-safearray->list minPt)) itemGap))
       )
    )
  )
  (princ)
)

;; Top-left MTEXT at (x, y), given width, in the notes style/height with exact line spacing.
(defun AddNoteMText (block x y width textString height lineSpacing / pt txt)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (setq txt (vla-addmtext block pt width textString))
  (vl-catch-all-apply 'vla-put-stylename (list txt "Notes"))
  (vla-put-height txt height)
  (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
  (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
  (vla-put-attachmentpoint txt 1)
  (vla-put-insertionpoint txt pt)
  txt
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
      
      ;; Bold + underlined Verdana header, same convention InsertOcpdCalculation/
      ;; InsertWireCalculation's own JS-built header line uses (\L starts underline, \l ends
      ;; it), so Notes reads as the same family of calc text on the sheet instead of a visibly
      ;; different font/size/style.
      ;; No trailing \P here — each numbered item below starts with its own \P, so a break here
      ;; too left a blank line between the header and item 1.
      (setq textStr (strcat "{\\fVerdana|b1|i0|c0|p34;\\L" headerText "\\l}"))
      ;; Numbered items: hanging indent (number, tab, wrapped lines aligned under the text) and
      ;; justified — same paragraph settings as every other notes block (coordinates.json
      ;; g02StackedColumn.paragraph).
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "\\P\\pxi-2.5,l2.5,qj,t2.5;" (itoa lineIdx) "." (chr 9) noteItem))
        (setq lineIdx (1+ lineIdx))
      )

      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )

      (vl-catch-all-apply
        '(lambda ()
           ;; Same text style/height as InsertOcpdCalculation/InsertWireCalculation (Verdana
           ;; "Notes" style, 0.125" height) — Notes previously used neither, so it stood
           ;; out at a different size/font next to the OCPD/Wire Calc text on the same sheet.
           (EnsureTextStyleNotes)
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-stylename txt "Notes")
           (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
           (vla-put-insertionpoint txt pt)
         )
      )
      ;; Same text height / line spacing as every other notes block.
      (StyleMText txt 0.12 1.5)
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
;; FUNCTION: InsertSimpleTitledBoxAt
;; Description: Draws a plain bordered box with a bold, centered title in a 0.4375"-tall top
;;              strip (divided from the body by a horizontal line) — used instead of a Table
;;              object for boxes that don't need real rows/columns (Location Map, General
;;              Notes, Engineering Scope of Work, Vicinity Map). A Table's row height silently
;;              auto-fits to content in ways that could grow it taller than requested; a plain
;;              polyline + line + MTEXT has no such behavior — its size is always exactly what's
;;              requested. Drawn fresh on every regenerate, same convention as the sheet border
;;              and logo box (not de-duplicated).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              width, height (REAL) - box size.
;;              title (STR) - bold, centered title text.
;;              bodyText (STR or nil) - optional left-aligned MTEXT content below the divider.
;;              skipBottomEdge (T or nil) - when T, only the left/top/right edges are drawn (no
;;                bottom segment) because this box sits flush against the sheet's own border
;;                line, which already draws that edge — two coincident lines there would double
;;                up/look like an overlap.
;; Returns:     None
;; ==========================================================================
(defun InsertSimpleTitledBoxAt (layoutName x y width height title bodyText skipBottomEdge / titleH dividerY block pts ptArray pline pt titleTxt bodyTxt)
  (setq titleH 0.4375)
  (setq dividerY (- y titleH))
  (setq block (vla-get-block (GetLayout layoutName)))
  (if skipBottomEdge
    (vl-catch-all-apply
      '(lambda ()
         (setq pts (list x (- y height) x y (+ x width) y (+ x width) (- y height)))
         (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
         (vlax-safearray-fill ptArray pts)
         (setq pline (vla-addlightweightpolyline block ptArray))
         (vla-put-layer pline "0")
       )
    )
    (DrawSheetBorderRect layoutName x (- y height) (+ x width) y)
  )
  (DrawLineOnLayoutIfMissing layoutName x dividerY (+ x width) dividerY)
  (vl-catch-all-apply
    '(lambda ()
       (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
       (vlax-safearray-fill pt (list (+ x (/ width 2.0)) (- y (/ titleH 2.0)) 0.0))
       (setq titleTxt (vla-addmtext block pt width (strcat "{\\fVerdana|b1;" title "}")))
       (vla-put-height titleTxt 0.12)
       (vla-put-attachmentpoint titleTxt 5)
       (vla-put-insertionpoint titleTxt pt)
     )
  )
  (if bodyText
    (vl-catch-all-apply
      '(lambda ()
         (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
         (vlax-safearray-fill pt (list (+ x 0.1250) (- dividerY 0.1250) 0.0))
         (setq bodyTxt (vla-addmtext block pt (- width 0.2500) bodyText))
         (vla-put-height bodyTxt 0.12)
         (vla-put-attachmentpoint bodyTxt 1)
         (vla-put-insertionpoint bodyTxt pt)
       )
    )
  )
  (setq *LastTitledBoxBody* bodyTxt) ; lets a caller restyle this box's body (see StyleMText)
  (princ)
)

;; ==========================================================================
;; FUNCTION: StyleMText
;; Description: Sets an MTEXT's text style, height and exact line spacing factor. nil-safe.
;; ==========================================================================
(defun StyleMText (txt height lineSpacing)
  (if txt
    (progn
      (EnsureTextStyleNotes)
      (vl-catch-all-apply 'vla-put-stylename (list txt "Notes"))
      (vl-catch-all-apply 'vla-put-height (list txt height))
      (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
      (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DeleteTablesByTitleAtX
;; Description: Deletes every table at insertion x whose title cell contains titlePlain — how
;;              stacked tables (whose y depends on the tables above them) replace old copies.
;; ==========================================================================
(defun DeleteTablesByTitleAtX (layoutName x titlePlain / ent t0 toDelete)
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (and (= (vla-get-objectname ent) "AcDbTable")
             (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
             (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
             (not (vl-catch-all-error-p t0))
             (vl-string-search (strcase titlePlain) (strcase t0)))
      (setq toDelete (cons ent toDelete))
    )
  )
  (foreach ent toDelete (vl-catch-all-apply 'vla-delete (list ent)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: StackAfterLastTable
;; Description: Moves *G02TableY* to gap below the real bottom edge of *LastTable* (the table
;;              the previous Insert...TableAt call drew), so the next table stacks under it.
;; ==========================================================================
(defun StackAfterLastTable (gap / ins)
  (if *LastTable*
    (progn
      (setq ins (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint *LastTable*))))
      (setq *G02TableY* (- (cadr ins) (vla-get-height *LastTable*) gap))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: MaxTextWidth
;; Description: Widest rendered width of a list of plain strings at height h in text style
;;              styleName (via textbox), used to fit table columns to their content.
;; ==========================================================================
(defun MaxTextWidth (strs h styleName / w tb s)
  (setq w 0.0)
  (foreach s strs
    (if (and s (/= s ""))
      (progn
        (setq tb (vl-catch-all-apply 'textbox (list (list (cons 1 s) (cons 40 h) (cons 7 styleName)))))
        (if (and tb (not (vl-catch-all-error-p tb)))
          (setq w (max w (- (car (cadr tb)) (car (car tb)))))
        )
      )
    )
  )
  w
)

;; ==========================================================================
;; FUNCTION: InsertBorderlessListTableAt
;; Description: 2-column list table with every gridline hidden (e.g. G-02 abbreviations).
;;              Rebuilt on every run (any table already at x,y is deleted first).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              title (STR) - title row text (MTEXT codes allowed), left aligned.
;;              colWidths (LIST of 2 REAL), titleH, rowH, textH, marginV, marginH (REAL).
;;              rows (LIST of (colA colB)).
;; ==========================================================================
(defun InsertBorderlessListTableAt (layoutName x y title titlePlain colWidths titleH rowH textH marginV marginH rows / existing block pt tableObj r c row)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (DeleteTablesByTitleAtX layoutName x titlePlain)
  ;; nil colWidths = fit each column to its longest text
  (if (not colWidths)
    (setq colWidths
      (list (+ (MaxTextWidth (mapcar 'car rows) textH "Notes") (* 2 marginH) 0.02)
            (+ (MaxTextWidth (mapcar 'cadr rows) textH "Notes") (* 2 marginH) 0.02)))
  )
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (1+ (length rows)) 2 rowH (nth 0 colWidths)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       (vla-SetColumnWidth tableObj 0 (nth 0 colWidths))
       (vla-SetColumnWidth tableObj 1 (nth 1 colWidths))
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (vla-SetText tableObj 0 0 title)
       (setq r 1)
       (foreach row rows
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 0 row)))
         (vl-catch-all-apply 'vla-SetText (list tableObj r 1 (nth 1 row)))
         (setq r (1+ r))
       )
       ;; Every cell: regular style, text height, left aligned, all four edges hidden.
       ;; Table-level hide per gridline type (1 2 4 8 16 32) x row type (1 2 4) one at a time,
       ;; in case the combined bitmask isn't accepted.
       (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj 63 7 :vlax-false))
       (foreach gt '(1 2 4 8 16 32)
         (foreach rt '(1 2 4)
           (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj gt rt :vlax-false))
         )
       )
       (setq r 0)
       (while (<= r (length rows))
         (setq c 0)
         (while (<= c 1)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c "Notes"))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c textH))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c 4))
           (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c 15 :vlax-false))
           (vl-catch-all-apply 'vla-SetGridVisibility2 (list tableObj r c 63 :vlax-false))
           (foreach gt '(1 2 4 8)
             (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c gt :vlax-false))
           )
           (setq c (1+ c))
         )
         (setq r (1+ r))
       )
       ;; Rows grown while the text was still at the default size don't shrink back on their
       ;; own — re-apply every row height last so all rows end up the same.
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (setq r 1)
       (while (<= r (length rows))
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLegendTableAt
;; Description: Borderless legend table — title row, then one symbol|label column pair per
;;              entry in cols. Symbol cells hold the block itself if the drawing defines it;
;;              a missing block leaves its cell empty.
;;              Rebuilt every run: any earlier table at x whose title matches is deleted first.
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner. title (STR, MTEXT codes ok),
;;              titlePlain (STR, for matching old copies),
;;              textH rowH symW gap marginV marginH (REAL),
;;              cols (LIST of LIST of (blockName label imagePath)) — imagePath (STR or nil) is
;;              a web-uploaded symbol image attached and fitted in the symbol cell instead of
;;              the block. Earlier runs' legend images (legend.json imageFilePrefix) are deleted.
;; ==========================================================================
(defun InsertLegendTableAt (layoutName x y title titlePlain textH rowH symW gap marginV marginH tableWidth cols / doc block pt tableObj nRows nCols r c ci col item ent t0 lblW lblWs extra f old colX rowTop)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (setq doc (vla-get-activedocument (vlax-get-acad-object)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (vlax-for ent block
    (if (and (= (vla-get-objectname ent) "AcDbTable")
             (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
             (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
             (not (vl-catch-all-error-p t0))
             (vl-string-search (strcase titlePlain) (strcase t0)))
      (vl-catch-all-apply 'vla-delete (list ent))
    )
  )
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase "legend-symbol-") (strcase f)))
          (setq old (cons ent old)))
      )
    )
  )
  (foreach ent old (vl-catch-all-apply 'vla-delete (list ent)))
  ;; Drawn legend symbols (legendSymbols.json) are XData-tagged — only those are deleted before redrawing.
  (EnsureLayerExists "0" 7)
  (DeleteLegendSymbols block)
  (setq nRows 1)
  (foreach col cols (setq nRows (max nRows (1+ (length col)))))
  (setq nCols (* 2 (length cols)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt nRows nCols rowH symW))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       ;; Label columns fit their text; with tableWidth set, the leftover (or shortfall) is
       ;; shared equally between the label columns so the table is exactly tableWidth wide.
       (setq lblWs (mapcar '(lambda (col) (+ (MaxTextWidth (mapcar 'cadr col) textH "Notes") (* 2 marginH) 0.02)) cols))
       (setq extra
         (if tableWidth
           (/ (- tableWidth (* symW (length cols)) (apply '+ lblWs) (* gap (1- (length cols)))) (length cols))
           0.0))
       (setq ci 0)
       (foreach col cols
         (setq lblW (+ (nth ci lblWs) extra))
         (vla-SetColumnWidth tableObj (* 2 ci) symW)
         (vla-SetColumnWidth tableObj (1+ (* 2 ci)) (if (< ci (1- (length cols))) (+ lblW gap) lblW))
         (setq r 1)
         (foreach item col
           (if (and (not (caddr item)) (not (cadddr item)) (BlockExists (car item)))
             (vl-catch-all-apply 'vla-SetBlockTableRecordId
               (list tableObj r (* 2 ci) (vla-get-objectid (vla-item (vla-get-blocks doc) (car item))) :vlax-true))
           )
           (vl-catch-all-apply 'vla-SetText (list tableObj r (1+ (* 2 ci)) (cadr item)))
           (setq r (1+ r))
         )
         (setq ci (1+ ci))
       )
       (vla-SetText tableObj 0 0 title)
       ;; All cells: regular style/height; symbols centered, labels and title left; no gridlines.
       (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj 63 7 :vlax-false))
       (foreach gt '(1 2 4 8 16 32)
         (foreach rt '(1 2 4)
           (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj gt rt :vlax-false))
         )
       )
       (setq r 0)
       (while (< r nRows)
         (setq c 0)
         (while (< c nCols)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c "Notes"))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c textH))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c (if (and (> r 0) (= (rem c 2) 0)) 5 4)))
           (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c 15 :vlax-false))
           (vl-catch-all-apply 'vla-SetGridVisibility2 (list tableObj r c 63 :vlax-false))
           (foreach gt '(1 2 4 8)
             (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c gt :vlax-false))
           )
           (setq c (1+ c))
         )
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  ;; Uploaded symbol images: attach, then fit inside the symbol cell (column 2*ci, row r) minus
  ;; the cell margins — cell edges read back from the finished table.
  (if tableObj
    (progn
      (setq ci 0 colX x)
      (foreach col cols
        (setq r 1 rowTop (- y (vla-GetRowHeight tableObj 0)))
        (foreach item col
          ;; Drawn symbol: scaled to fit the symbol cell minus margins, centered.
          (if (cadddr item)
            (vl-catch-all-apply 'DrawLegendSymbol
              (list layoutName "0"
                (+ colX marginH) (+ (- rowTop (vla-GetRowHeight tableObj r)) marginV)
                (- (vla-GetColumnWidth tableObj (* 2 ci)) (* 2 marginH))
                (- (vla-GetRowHeight tableObj r) (* 2 marginV))
                (cadddr item)))
          )
          (if (caddr item)
            (progn
              (InsertRasterImage layoutName (caddr item) (+ colX marginH) (- rowTop rowH) (- symW (* 2 marginH)))
              (FitLayoutImagesByFile layoutName (strcat (vl-filename-base (caddr item)) (vl-filename-extension (caddr item)))
                (+ colX marginH) (+ (- rowTop (vla-GetRowHeight tableObj r)) marginV)
                (- (vla-GetColumnWidth tableObj (* 2 ci)) (* 2 marginH))
                (- (vla-GetRowHeight tableObj r) (* 2 marginV)))
            )
          )
          (setq rowTop (- rowTop (vla-GetRowHeight tableObj r)) r (1+ r))
        )
        (setq colX (+ colX (vla-GetColumnWidth tableObj (* 2 ci)) (vla-GetColumnWidth tableObj (1+ (* 2 ci)))) ci (1+ ci))
      )
    )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLegendSymbol
;; Description: Draws one legend symbol (legendSymbols.json) as linework on its own layer
;;              (drawing's 4th/5th items: layer name + color; else layerName), scaled
;;              uniformly from its w x h design box (origin at center, y up) to fit the box
;;              bx,by (lower-left) bw x bh, centered. drawing = (list w h shapes) — see
;;              legendSymbolLisp in lispGenerator.ts for the shape list format.
;; ==========================================================================
(defun DrawLegendSymbol (layoutName layerName bx by bw bh drawing / block s cx cy ent sh pts flat arr color fill txt)
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; The symbol's own layer (legendSymbols.json layerPerSymbol), created if missing.
  (if (nth 3 drawing)
    (progn
      (setq layerName (nth 3 drawing))
      (EnsureLayerExists layerName (nth 4 drawing))
    )
  )
  (setq s (min (/ bw (car drawing)) (/ bh (cadr drawing)))
        cx (+ bx (/ bw 2.0))
        cy (+ by (/ bh 2.0)))
  (foreach sh (caddr drawing)
    (setq ent nil color nil fill nil)
    (cond
      ((= (car sh) "L")
        (setq color (nth 5 sh)
              ent (vla-AddLine block
                    (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0)
                    (vlax-3d-point (+ cx (* s (nth 3 sh))) (+ cy (* s (nth 4 sh))) 0.0))))
      ((= (car sh) "P")
        (setq color (nth 2 sh) fill (nth 3 sh) pts (nth 4 sh) flat nil)
        (while pts
          (setq flat (append flat (list (+ cx (* s (car pts))) (+ cy (* s (cadr pts))))))
          (setq pts (cddr pts)))
        (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
        (vlax-safearray-fill arr flat)
        (setq ent (vla-AddLightWeightPolyline block arr))
        (if (nth 1 sh) (vla-put-Closed ent :vlax-true)))
      ((= (car sh) "C")
        (setq color (nth 4 sh) fill (nth 5 sh)
              ent (vla-AddCircle block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) (* s (nth 3 sh)))))
      ((= (car sh) "A")
        (setq color (nth 6 sh)
              ent (vla-AddArc block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) (* s (nth 3 sh))
                    (* pi (/ (nth 4 sh) 180.0)) (* pi (/ (nth 5 sh) 180.0)))))
      ((= (car sh) "T")
        (setq color (nth 5 sh)
              ent (vla-AddMText block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) 0.0 (nth 4 sh)))
        (vl-catch-all-apply 'vla-put-StyleName (list ent "Notes"))
        (vla-put-Height ent (* s (nth 3 sh)))
        (vla-put-AttachmentPoint ent 5)
        (vla-put-InsertionPoint ent (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0)))
    )
    (if ent
      (progn
        (vla-put-Layer ent layerName)
        (if color (vla-put-Color ent color))
        (TagLegendSymbol ent)
        (if fill (LegendSolidFill block ent fill layerName))
      )
    )
  )
  (princ)
)

;; SOLID hatch inside a closed boundary entity (polyline/circle), on layerName in color.
(defun LegendSolidFill (block boundary color layerName / h loop)
  (vl-catch-all-apply
    '(lambda ()
       (setq h (vla-AddHatch block 1 "SOLID" :vlax-true)) ; 1 = predefined pattern
       (setq loop (vlax-make-safearray vlax-vbObject '(0 . 0)))
       (vlax-safearray-fill loop (list boundary))
       (vla-AppendOuterLoop h loop)
       (vla-Evaluate h)
       (vla-put-Layer h layerName)
       (vla-put-Color h color)
       (TagLegendSymbol h)
     )
  )
)

;; XData tag (legendSymbols.json xdataApp) marking an entity as a drawn legend symbol.
(defun TagLegendSymbol (obj)
  (regapp "WEBLEGENDSYMBOL")
  (vl-catch-all-apply 'entmod
    (list (append (entget (vlax-vla-object->ename obj)) (list (list -3 (list "WEBLEGENDSYMBOL" (cons 1000 "LEGEND")))))))
)

;; Deletes every entity in blk tagged by TagLegendSymbol (any entity type) — previous run's symbols.
(defun DeleteLegendSymbols (blk / old)
  (vlax-for ent blk
    (if (cdr (assoc -3 (entget (vlax-vla-object->ename ent) (list "WEBLEGENDSYMBOL"))))
      (setq old (cons ent old)))
  )
  (foreach e old (vl-catch-all-apply 'vla-delete (list e)))
)

;; ==========================================================================
;; FUNCTION: InsertKeyTableAt
;; Description: 2-column key table (e.g. G-02 conductor insulation key). Rebuilt on every run
;;              (any table already at x,y is deleted first) so config edits always show up.
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              title (STR) - bold title row text.
;;              colWidths (LIST of 2 REAL), titleH (REAL) - title row height.
;;              rows (LIST) - each (kind colA colB height): kind "S" = merged bold centered
;;                heading, "D" = label/value row (left aligned), "N" = merged left-aligned note.
;; ==========================================================================
(defun InsertKeyTableAt (layoutName x y bottomY title colWidths titleH textH marginV marginH tableWidth rows / existing block pt tableObj width r row kind c0 c1 headW tblH ent t0)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (DeleteTablesByTitleAtX layoutName x title)
  (EnsureTextStyleNotesBold)
  ;; nil colWidths = fit: label/value columns to their longest text, widened if a merged
  ;; heading (or the title) needs more room than the two columns give.
  (if (not colWidths)
    (progn
      (setq c0 (+ (MaxTextWidth (mapcar 'cadr (vl-remove-if-not '(lambda (rw) (= (car rw) "D")) rows)) textH "Notes") (* 2 marginH) 0.02))
      (setq c1 (+ (MaxTextWidth (mapcar 'caddr (vl-remove-if-not '(lambda (rw) (= (car rw) "D")) rows)) textH "Notes") (* 2 marginH) 0.02))
      (setq headW (+ (MaxTextWidth (cons title (mapcar 'cadr (vl-remove-if-not '(lambda (rw) (= (car rw) "S")) rows))) textH "Notes-Bold") (* 2 marginH) 0.02))
      (if (< (+ c0 c1) headW) (setq c1 (- headW c0)))
      (setq colWidths (list c0 c1))
    )
  )
  ;; tableWidth set: label column keeps its width, the value column takes the rest.
  (if tableWidth (setq colWidths (list (nth 0 colWidths) (- tableWidth (nth 0 colWidths)))))
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; Bottom-anchored tables move with their own height, so also delete any earlier copy at this
  ;; x whose title cell carries the same title.
  (if bottomY
    (vlax-for ent block
      (if (and (= (vla-get-objectname ent) "AcDbTable")
               (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
               (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
               (not (vl-catch-all-error-p t0))
               (vl-string-search (strcase title) (strcase t0)))
        (vl-catch-all-apply 'vla-delete (list ent))
      )
    )
  )
  (setq width (apply '+ colWidths))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (1+ (length rows)) 2 titleH (/ width 2.0)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (FormatTableRows tableObj 4)
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       (vla-SetColumnWidth tableObj 0 (nth 0 colWidths))
       (vla-SetColumnWidth tableObj 1 (nth 1 colWidths))
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (vla-SetText tableObj 0 0 title)
       (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj 0 0 textH))
       (setq r 1)
       (foreach row rows
         (setq kind (nth 0 row))
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (nth 3 row)))
         (cond
           ((= kind "S")
            (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 1))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "Notes-Bold"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 5))
           )
           ((= kind "N")
            (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 1))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "Notes"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 4))
           )
           (t
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 1 (nth 2 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "Notes"))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 1 "Notes"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 4))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 1 4))
           )
         )
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 0 textH))
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 1 textH))
         (setq r (1+ r))
       )
       ;; Re-apply row heights last (rows grown at the default text size don't shrink back).
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (setq r 1)
       (foreach row rows
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (nth 3 row)))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
       ;; bottomY given: slide the table up/down so its real bottom edge sits on bottomY.
       (if bottomY
         (progn
           (setq tblH (vla-get-height tableObj))
           (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
           (vlax-safearray-fill pt (list x (+ bottomY tblH) 0.0))
           (vla-put-insertionpoint tableObj pt)
         )
       )
     )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRightInfoTableAt
;; Description: Inserts one 7-row, 2-column info table at (x, y) — shared by both the top and
;;              bottom info tables in the right-side title block, since they're the same shape
;;              (just different content/merge pattern/position/row heights). Self-heals a stale
;;              table left over from an older generator version/row-count. rowHeights is a list
;;              of 7 reals (one per row — a normal row is 0.3500", the title row defaults to
;;              0.4375" elsewhere, but this function just uses whatever list it's given). rowAligns
;;              is a list of 7 AcCellAlignment codes (1-9) or nil per row, overriding
;;              InsertCustomTableAt's own Middle Center default for that one row — e.g. Bottom
;;              Center (8) so a row that's also carrying an image overlay doesn't have its own
;;              cell text sitting underneath/behind that image.
;; ==========================================================================
(defun InsertRightInfoTableAt (layoutName x y title header rowsData mergeRanges rowHeights rowAligns / existingTable tableObj totalHeight r h a)
  (setq totalHeight 0)
  (foreach h rowHeights (setq totalHeight (+ totalHeight h)))
  ;; Always rebuilt — reusing an existing table left its old text/merges in place, so project
  ;; edits (system information, scale, date, ...) never reached a drawing that already had one.
  (setq existingTable (GetTableAtCoordinate layoutName x y))
  (if existingTable (vl-catch-all-apply 'vla-delete (list existingTable)))
  ;; One row per rowHeights entry (SYSTEM INFORMATION has 6, the bottom info table 7).
  (InsertCustomTableAt layoutName title x y 3.5000 totalHeight (length rowHeights) 2 (list 1.7500 1.7500) header rowsData nil mergeRanges)
  ;; Apply the real per-row heights/alignment past InsertCustomTableAt's own fixed 0.4375"(row 0)/
  ;; 0.3500"(rows 1-6)/Middle Center defaults.
  (setq tableObj (GetTableAtCoordinate layoutName x y))
  (if tableObj
    (progn
      ;; Title block's own text height (font.json rightTitleBlockTableTextHeight), not the shared
      ;; tableTextHeight FormatTableRows applied. 1 = data, 2 = title, 4 = header rows.
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.11))
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.11))
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.11))
      (setq r 0)
      (foreach h rowHeights
        (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h))
        (setq r (1+ r))
      )
      (setq r 0)
      (foreach a rowAligns
        (if a
          (progn
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 a))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 1 a))
          )
        )
        (setq r (1+ r))
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertBannerTableAt
;; Description: One-column table (e.g. the G-01 top band): one centered row per line, each with
;;              its own text style and height. Rebuilt every run (old table at x,y deleted).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left, width (REAL),
;;              lines (LIST of STR), rowHeights (LIST of REAL), styles (LIST of STR),
;;              textHs (LIST of REAL).
;; ==========================================================================
(defun InsertBannerTableAt (layoutName x y width lines rowHeights styles textHs / existing block pt tableObj r)
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (length lines) 1 (car rowHeights) width))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (setq r 0)
       (foreach s lines
         (vl-catch-all-apply 'vla-SetText (list tableObj r 0 s))
         (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 (nth r styles)))
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 0 (nth r textHs)))
         (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 5))
         (setq r (1+ r))
       )
       (setq r 0)
       (foreach h rowHeights (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h)) (setq r (1+ r)))
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertTitleBlockProjectAt
;; Description: Right title block project info + revision history as TWO separate tables:
;;              the revision table (REVISION HISTORY title, REV|DATE|DESCRIPTION header, one row
;;              per revision) with its bottom edge on bottomY (the top of the bottom info table),
;;              and the project table (project line, project name, address, site coordinates)
;;              sitting directly on top of it. Both rebuilt every run (old copies found by
;;              titlePlain / the revision title in their first cell).
;; Arguments:   layoutName (STR), x, bottomY (REAL), titlePlain (STR),
;;              lines (LIST of 5 STR: 4 project lines + REVISION HISTORY title),
;;              headers (LIST of 3 STR), revRows (LIST of (rev date desc)),
;;              colWidths (LIST of 3 REAL), rowHeights (LIST of 6 REAL: 4 project rows, revision
;;              title row, header row), revRowH, textH, nameH (REAL),
;;              revStyle (STR) - text style of the revision rows.
;; ==========================================================================
(defun InsertTitleBlockProjectAt (layoutName x bottomY titlePlain lines headers revRows colWidths rowHeights revRowH textH nameH revStyle / block revTable projTable revTop)
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (DeleteTablesByTitleAtX layoutName x titlePlain)
  (DeleteTablesByTitleAtX layoutName x (nth 4 lines))
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; Revision history table: title row, header row, revision rows.
  (setq revTable (TitleBlockTableAt block x bottomY colWidths
                   (append (list (list (nth 4 lines))) (list headers) revRows)
                   (append (list (nth 4 rowHeights) (nth 5 rowHeights)) (mapcar '(lambda (rr) revRowH) revRows))
                   (lambda (r) (if (< r 2) "Notes-Bold" revStyle))
                   (lambda (r) textH)))
  (setq revTop (if revTable (+ bottomY (vla-get-height revTable)) bottomY))
  ;; Project table: 4 merged rows (row 1 = project name, larger text), all bold.
  (setq projTable (TitleBlockTableAt block x revTop colWidths
                    (mapcar 'list (list (nth 0 lines) (nth 1 lines) (nth 2 lines) (nth 3 lines)))
                    (list (nth 0 rowHeights) (nth 1 rowHeights) (nth 2 rowHeights) (nth 3 rowHeights))
                    (lambda (r) "Notes-Bold")
                    (lambda (r) (if (= r 1) nameH textH))))
  (princ)
)

;; 3-column table whose real bottom edge sits on bottomY. rows: LIST of rows, each either one
;; string (merged across all 3 columns) or 3 strings. styleFn / heightFn: row index -> text
;; style / text height. Returns the table (nil on failure).
(defun TitleBlockTableAt (block x bottomY colWidths rows rowHeights styleFn heightFn / pt tableObj r c row)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x (+ bottomY (apply '+ rowHeights)) 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (length rows) 3 (car rowHeights) (nth 0 colWidths)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (setq c 0)
       (foreach w colWidths (vla-SetColumnWidth tableObj c w) (setq c (1+ c)))
       (setq r 0)
       (foreach row rows
         (if (= (length row) 1) (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 2)))
         (setq c 0)
         (foreach s row
           (vl-catch-all-apply 'vla-SetText (list tableObj r c s))
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c (styleFn r)))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c (heightFn r)))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c 5))
           (setq c (1+ c))
         )
         (setq r (1+ r))
       )
       ;; Row heights last (rows grown at the default text size don't shrink back), then slide
       ;; the table so its real bottom edge sits on bottomY.
       (setq r 0)
       (foreach h rowHeights (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h)) (setq r (1+ r)))
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
       (vlax-safearray-fill pt (list x (+ bottomY (vla-get-height tableObj)) 0.0))
       (vla-put-insertionpoint tableObj pt)
     )
  )
  tableObj
)

;; ==========================================================================
;; FUNCTION: InsertRightSideTitleBlockAt
;; Description: Inserts the right-side title block at (x, y) — a blank square logo box (the
;;              Client Logo, when one is uploaded), a 7-row info table right below it, and a
;;              second 7-row info table anchored to the sheet's bottom margin. Every row of each
;;              table is merged into one full-width cell except its last row(s), which stay split
;;              into two separate columns (the top table's last 1 row; the bottom table's last 2).
;;              The bottom table's row 1 is 6x a normal row to hold both the Company Logo (a
;;              raster overlay — companyLogoImagePath/X/Y/Width/Height is the fit box above the
;;              company text; the attached image is scaled and centered in it by FitEntityInBoxCenter)
;;              and the Company Information text (that row's own cell text, bottom-aligned so it
;;              sits below the logo instead of behind it); row 2 is 4x a normal row, a free-text
;;              Note. logoImagePath/logoX/logoY/logoWidth are nil unless a logo is set — x/y/width
;;              are precomputed in lispGenerator.ts from the image's real aspect ratio so it's
;;              centered and fully contained inside the box (BricsCAD's -IMAGEATTACH only takes a
;;              width to scale by, not a bounding box to fit within). top/bottomTitle, top/
;;              bottomHeader, top/bottomRowsData, top/bottomMergeRanges and top/bottomRowHeights/
;;              RowAligns are all built in lispGenerator.ts.
;; ==========================================================================
(defun InsertRightSideTitleBlockAt (layoutName x y logoImagePath logoX logoY logoWidth topTitle topHeader topRowsData topMergeRanges topRowHeights topRowAligns bottomTitle bottomHeader bottomRowsData bottomMergeRanges bottomRowHeights bottomRowAligns companyLogoImagePath companyLogoX companyLogoY companyLogoWidth companyLogoHeight / infoTable bottomY bottomTotalHeight h r)
  ;; Logo box — a plain bordered square reserved for the Client Logo, drawn fresh on every
  ;; regenerate (same convention as the sheet border itself, which isn't de-duplicated either).
  (DrawSheetBorderRect layoutName x (- y 3.5000) (+ x 3.5000) y)
  (if logoImagePath
    (progn
      (InsertRasterImage layoutName logoImagePath logoX logoY logoWidth)
      ;; -IMAGEATTACH's width isn't reliable (depends on the image's own resolution units), so
      ;; fit the newest client logo inside the box minus its margin (coordinates.json clientLogo),
      ;; centered — same as the company logo below.
      (FitLayoutImagesByFile layoutName "client-logo.png" (+ x 0.1500) (+ (- y 3.5000) 0.1500) 3.2000 3.2000)
    )
  )
  ;; Top info table, right below the logo box.
  (InsertRightInfoTableAt layoutName x (- y 3.5000) topTitle topHeader topRowsData topMergeRanges topRowHeights topRowAligns)
  ;; Bottom info table — lands exactly flush with the sheet's bottom border (top-left y is
  ;; 0.3750 + the sum of bottomRowHeights, zero gap below it). Its own last row's bottom gridline
  ;; (both columns) is hidden right after, same fix as the G-01 General Notes/Engineering Scope of
  ;; Work/Vicinity Map tables, so that shared line doesn't double up with the sheet border.
  (setq bottomTotalHeight 0)
  (foreach h bottomRowHeights (setq bottomTotalHeight (+ bottomTotalHeight h)))
  (setq bottomY (+ 0.3750 bottomTotalHeight))
  (InsertRightInfoTableAt layoutName x bottomY bottomTitle bottomHeader bottomRowsData bottomMergeRanges bottomRowHeights bottomRowAligns)
  (if companyLogoImagePath
    (progn
      (InsertRasterImage layoutName companyLogoImagePath companyLogoX companyLogoY companyLogoWidth)
      ;; -IMAGEATTACH's scale isn't a reliable width (it depends on the image's own resolution
      ;; units), and (entlast) isn't reliably the new image — so find the logo image(s) on this
      ;; layout by file name, keep the newest, delete older copies, and fit it into the box.
      (if companyLogoHeight
        (FitLayoutImagesByFile layoutName "company-logo.png" companyLogoX companyLogoY companyLogoWidth companyLogoHeight)
      )
    )
  )
  (setq infoTable (GetTableAtCoordinate layoutName x bottomY))
  (if infoTable
    (progn
      ;; Last row's bottom edge hidden (it sits on the sheet border). Per-cell methods — the
      ;; table-level vla-SetGridVisibility/vla-SetTextHeight take different arguments and were
      ;; silently failing here.
      (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable 6 0 4 :vlax-false))
      (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable 6 1 4 :vlax-false))
      ;; Rows 5/6 (SCALE/REV, DATE/sheet number) split the 3.5" table into two 1.75"-wide cells —
      ;; too narrow for the default 0.15" text without wrapping/spilling past the cell.
      ;; DATE ("DATE: M/D/YYYY") is longer than the other three, so it gets an even smaller size
      ;; to keep it on one line instead of wrapping and spilling into the row below.
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 5 0 0.11))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 5 1 0.11))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 6 0 0.11))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 6 1 0.11))
      ;; Rows that grew while the text was still full size don't shrink back on their own —
      ;; re-apply every row height so the table ends flush on the sheet border again.
      (setq r 0)
      (foreach h bottomRowHeights
        (vl-catch-all-apply 'vla-SetRowHeight (list infoTable r h))
        (setq r (1+ r))
      )
      (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))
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

;; Bold counterpart of EnsureTextStyleNotes — same Verdana face, requested with the actual Bold
;; flag (SetFont's 2nd arg) so title/header table rows read bold without any per-cell MTEXT
;; format-code hacks (e.g. "{\b1;...}" baked into the string itself).
(defun EnsureTextStyleNotesBold (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "Notes-Bold")))
    (progn
      (setq textStyle (vla-add textStyles "Notes-Bold"))
      (vl-catch-all-apply 'vla-SetFont (list textStyle "Verdana" :vlax-true :vlax-false 0 34))
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; ==========================================================================
;; FUNCTION: FormatTableRows
;; Description: The one shared table-formatting call every Insert*Table function uses instead
;;              of hand-rolling its own style/height/alignment — Title and Header rows always
;;              get the bold style + Middle Center; Data rows get the regular style + whatever
;;              alignment the caller asks for (nil = Middle Center, matching the old default).
;;              Row-type codes are AutoCAD's real AcRowType enum (acDataRow=1, acTitleRow=2,
;;              acHeaderRow=4) — NOT 1/2/4 in Title/Header/Data order, a mislabeling that stayed
;;              invisible as long as every row type was set to the exact same style/height/
;;              alignment; it surfaced as DATA rows turning bold (row-type 1 is really Data, not
;;              Title) the moment Title/Header and Data first needed genuinely different styles.
;; Arguments:   tableObj (OBJ), dataAlign (INT or nil) - AutoCAD cell alignment code for Data
;;              rows: 1-3 Top L/C/R, 4-6 Middle L/C/R, 7-9 Bottom L/C/R.
;; Returns:     None
;; ==========================================================================
(defun FormatTableRows (tableObj dataAlign / )
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes-Bold")) ; Title (acTitleRow=2)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes-Bold")) ; Header (acHeaderRow=4)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; Data (acDataRow=1)
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.12))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.12))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.12))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 (if dataAlign dataAlign 5)))
  (princ)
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
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.12))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.12))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.12))
          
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
          
          ;; Create table: numRows rows, 2 columns, row height/column width from labels.json
          (setq tableObj (vla-AddTable block pt numRows 2 0.35 4.25))
          
          ;; Set table style — Title/Header bold + Middle Center, Data regular + Middle Center
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          (FormatTableRows tableObj nil)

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
         ("E-03.1" "LOAD CALCULATIONS AND VOLTAGE DROP")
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
         ;; Create MText object — width/style/height from src/config/mtextFormats.json
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.125)
       (vla-put-width mtextObj 9.5)
       (vla-put-attachmentpoint mtextObj 1) ; 1 = acAttachmentPointTopLeft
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
       (setq mtextObj (vla-addmtext block ptSafearray 11.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.125)
       (vla-put-width mtextObj 11.5)
       (vla-put-attachmentpoint mtextObj 7) ; 7 = acAttachmentPointBottomLeft — the given pt IS the block's bottom-left corner, not its top-left
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLineOnLayoutIfMissing
;; Description: Draws a straight AcDbLine on a layout from (x1,y1) to (x2,y2), skipping it if a
;;              line with matching endpoints already exists there — safe to call every
;;              regenerate/MAIN run without piling up duplicate divider lines.
;; Arguments:   layoutName (STR), x1/y1/x2/y2 (REAL) - endpoints, Z assumed 0.
;; Returns:     None
;; ==========================================================================
(defun DrawLineOnLayoutIfMissing (layoutName x1 y1 x2 y2 / acadObj doc lay block exists sp ep lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (and (not exists) (= (vla-get-objectname ent) "AcDbLine"))
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) y1 0.01)
                 (equal (car ep) x2 0.01) (equal (cadr ep) y2 0.01))
          (setq exists T)
        )
      )
    )
  )
  (if (not exists)
    (vl-catch-all-apply '(lambda () (setq lineObj (vla-addline block (Pt3 x1 y1) (Pt3 x2 y2)))))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawTrackedHorizontalLine
;; Description: Draws one horizontal divider line starting at x1, self-correcting when ITS OWN Y
;;              position drifts a little (e.g. a table above it grows/shrinks a row) — an existing
;;              horizontal line on this layout that starts at x1 (same left anchor) AND sits within
;;              2" of the new y is treated as the SAME divider (stale from the last height) and
;;              erased before the new one is drawn. The 2" bound matters: every Load Schedule
;;              table's own divider on a sheet shares this exact x1 (the common left margin), so
;;              without it this would erase every OTHER table's divider too, not just this one's
;;              stale copy — multiple tables cascaded on one sheet would only ever keep the last
;;              divider drawn. Real height drift (a wrapped row, etc.) is at most ~1"; two
;;              different tables' dividers are always ≥4" apart (cascade gap + a table's own
;;              height), so 2" safely separates "this divider moved a bit" from "that's a
;;              different table's divider entirely."
;;              drawIt (T/nil) — when nil, any stale line found near y is still erased (so a table
;;              that used to cascade something below it and no longer does doesn't leave an orphan
;;              line behind), but no new line is drawn.
;; Arguments:   layoutName (STR), x1 (REAL) - left anchor, y (REAL) - height, x2 (REAL) - right end,
;;              drawIt (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawTrackedHorizontalLine (layoutName x1 y x2 drawIt / acadObj doc lay block sp ep toErase)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq toErase nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbLine")
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) (cadr ep) 0.01)
                 (<= (abs (- (cadr sp) y)) 2.0))
          (setq toErase (cons ent toErase))
        )
      )
    )
  )
  (foreach ent toErase (vl-catch-all-apply 'vla-delete (list ent)))
  (if drawIt
    (vl-catch-all-apply '(lambda () (vla-addline block (Pt3 x1 y) (Pt3 x2 y))))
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
;; FUNCTION: DrawRectIfMissing
;; Description: DrawSheetBorderRect, skipped when the layout already has a closed 4-vertex
;;              polyline with exactly these corners — so regenerating doesn't stack copies.
;; ==========================================================================
(defun DrawRectIfMissing (layoutName x1 y1 x2 y2 / block found coords xs ys)
  (setq block (vla-get-block (GetLayout layoutName)))
  (vlax-for ent block
    (if (and (not found)
             (= (vla-get-objectname ent) "AcDbPolyline")
             (= (vla-get-closed ent) :vlax-true))
      (progn
        (setq coords (vlax-safearray->list (vlax-variant-value (vla-get-coordinates ent))))
        (if (= (length coords) 8)
          (progn
            (setq xs (list (nth 0 coords) (nth 2 coords) (nth 4 coords) (nth 6 coords))
                  ys (list (nth 1 coords) (nth 3 coords) (nth 5 coords) (nth 7 coords)))
            (if (and (equal (apply 'min xs) (min x1 x2) 1e-4) (equal (apply 'max xs) (max x1 x2) 1e-4)
                     (equal (apply 'min ys) (min y1 y2) 1e-4) (equal (apply 'max ys) (max y1 y2) 1e-4))
              (setq found T)
            )
          )
        )
      )
    )
  )
  (if (not found) (DrawSheetBorderRect layoutName x1 y1 x2 y2))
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
       (vla-put-TextStyleName mleaderObj "Notes")
       (vla-put-TextHeight mleaderObj 0.12) ; after the style, which can reset it
     )
  )
  ;; Background mask (font.json mleaderBackgroundMask) so the label stays readable over the map image.
  (if mleaderObj (SetMLeaderBackgroundMask mleaderObj 1.5 T))
  (princ)
)

;; Turns on an MLeader's text Background Mask (Properties > Background mask): TextBackgroundFill via
;; ActiveX, then the DXF codes for what ActiveX doesn't expose — 292 fill on, 291 use drawing
;; background color, 141 border offset factor. Only codes already on the entity are replaced.
(defun SetMLeaderBackgroundMask (mleaderObj offsetFactor useBgColor / ent ed)
  (vl-catch-all-apply 'vla-put-TextBackgroundFill (list mleaderObj :vlax-true))
  (vl-catch-all-apply
    '(lambda ()
       (setq ent (vlax-vla-object->ename mleaderObj))
       (setq ed (entget ent))
       (if (assoc 292 ed) (setq ed (subst (cons 292 1) (assoc 292 ed) ed)))
       (if (assoc 291 ed) (setq ed (subst (cons 291 (if useBgColor 1 0)) (assoc 291 ed) ed)))
       (if (assoc 141 ed) (setq ed (subst (cons 141 offsetFactor) (assoc 141 ed) ed)))
       (entmod ed)
       (entupd ent)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRasterImage
;; Description: Attaches a raster image file (a reference map uploaded in the web
;;              app, saved to disk alongside this .lsp) into layoutName's paper
;;              space. There's no ActiveX method to CREATE a new raster image
;;              reference, so this is the one place this file uses the command
;;              line (-IMAGEATTACH) instead of vla-* calls — wrapped in
;;              vl-catch-all-apply and a CTAB restore so a prompt-sequence
;;              mismatch or missing file can't halt the rest of the automation.
;; Arguments:   layoutName (STR), imagePath (STR) - absolute path on disk,
;;              x, y (REAL) - insertion point, width (REAL) - target width;
;;              BricsCAD scales height to preserve the image's aspect ratio.
;; Returns:     None
;; ==========================================================================
(defun FitEntityInBoxCenter (obj bx by bw bh / minPt maxPt p0 p1 w h s)
  ;; Uniformly scales obj (aspect kept) to the largest size fitting the bw x bh box whose
  ;; lower-left is (bx, by), then centers it in that box. Uses the real bounding box.
  (FitEntityInBox obj bx by bw bh nil)
)

(defun FitEntityInBox (obj bx by bw bh cover / minPt maxPt p0 p1 w h s)
  ;; cover nil = contain (whole entity inside the box, gaps on one axis); cover T = fill the box
  ;; on both axes (aspect kept), centered — the caller clips off the overflow.
  (vla-GetBoundingBox obj 'minPt 'maxPt)
  (setq p0 (vlax-safearray->list minPt) p1 (vlax-safearray->list maxPt))
  (setq w (- (car p1) (car p0)) h (- (cadr p1) (cadr p0)))
  (if (and (> w 0.0) (> h 0.0))
    (progn
      (setq s (if cover (max (/ bw w) (/ bh h)) (min (/ bw w) (/ bh h))))
      (vla-ScaleEntity obj (vlax-3d-point p0) s)
      (setq w (* w s) h (* h s))
      (vla-Move obj (vlax-3d-point p0) (vlax-3d-point (list (+ bx (/ (- bw w) 2.0)) (+ by (/ (- bh h) 2.0)) 0.0)))
    )
  )
  (princ)
)

(defun ClipRasterToBox (layoutName obj bx by bw bh / arr r oldCtab oldCmdEcho)
  ;; Rectangular clip boundary on a raster image (WCS box, lower-left bx,by). ActiveX first; the
  ;; IMAGECLIP command as a fallback where ClipBoundary isn't exposed.
  (setq arr (vlax-make-safearray vlax-vbDouble '(0 . 9)))
  (vlax-safearray-fill arr (list bx by (+ bx bw) by (+ bx bw) (+ by bh) bx (+ by bh) bx by))
  (setq r (vl-catch-all-apply 'vla-ClipBoundary (list obj arr)))
  (if (vl-catch-all-error-p r)
    (progn
      (setq oldCtab (getvar "CTAB") oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (command "._IMAGECLIP" (vlax-vla-object->ename obj) "_N" "_R"
                    (list bx by) (list (+ bx bw) (+ by bh)))
           (while (> (getvar "CMDACTIVE") 0) (command ""))
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (vl-catch-all-apply '(lambda () (setvar "CMDECHO" oldCmdEcho)))
    )
  )
  (vl-catch-all-apply 'vla-put-ClippingEnabled (list obj :vlax-true))
  (princ)
)

(defun FitLayoutImagesByFile (layoutName fileTag bx by bw bh)
  (FitLayoutImagesByFileMode layoutName fileTag bx by bw bh nil)
)

(defun FillLayoutImagesByFile (layoutName fileTag bx by bw bh)
  ;; Like FitLayoutImagesByFile, but the image covers the whole box and is clipped to it.
  (FitLayoutImagesByFileMode layoutName fileTag bx by bw bh T)
)

(defun FitLayoutImagesByFileMode (layoutName fileTag bx by bw bh cover / imgs f)
  ;; Every raster image on the layout whose file path contains fileTag: the newest is kept and
  ;; fitted (FitEntityInBox; cover T also clips it to the box), older copies from previous runs
  ;; are deleted.
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f)))
          (setq imgs (cons ent imgs)) ; block order is creation order, so newest ends up first
        )
      )
    )
  )
  (if imgs
    (progn
      (foreach e (cdr imgs) (vl-catch-all-apply 'vla-delete (list e)))
      (setq f (vl-catch-all-apply 'FitEntityInBox (list (car imgs) bx by bw bh cover)))
      (if (and cover (not (vl-catch-all-error-p f)))
        (setq f (vl-catch-all-apply 'ClipRasterToBox (list layoutName (car imgs) bx by bw bh)))
      )
      (if (vl-catch-all-error-p f)
        (LogMsg (strcat "\n[IMAGE] Couldn't fit " fileTag ": " (vl-catch-all-error-message f)))
        (LogMsg (strcat "\n[IMAGE] Fitted " fileTag " on " layoutName))
      )
    )
    (LogMsg (strcat "\n[IMAGE] No " fileTag " image found on " layoutName " to fit"))
  )
  (princ)
)

(defun FindLayoutImageByFile (blk fileTag / f img)
  ;; Newest raster image in blk whose file path contains fileTag (block order = creation order).
  (vlax-for ent blk
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f))) (setq img ent))
      )
    )
  )
  img
)

(defun ImageFractionToPoint (img fx fy / org)
  ;; 0-1 fraction of the FULL image (x right, y DOWN, as drawn in the web app) -> drawing point,
  ;; via the image's own Origin/ImageWidth/ImageHeight so fit/scale/clip never shift it.
  (setq org (vlax-safearray->list (vlax-variant-value (vla-get-Origin img))))
  (list (+ (car org) (* fx (vla-get-ImageWidth img)))
        (+ (cadr org) (* (- 1.0 fy) (vla-get-ImageHeight img))))
)

(defun DeleteWebMarkupsFor (blk fileTag objName / old xd)
  ;; Deletes every objName entity tagged (xdata WEBIMAGEMARKUP) with fileTag by a previous run.
  (vlax-for ent blk
    (if (= (vla-get-objectname ent) objName)
      (progn
        (setq xd (cdr (assoc -3 (entget (vlax-vla-object->ename ent) (list "WEBIMAGEMARKUP")))))
        (if (and xd (= (cdr (assoc 1000 (cdar xd))) fileTag)) (setq old (cons ent old)))
      )
    )
  )
  (foreach e old (vl-catch-all-apply 'vla-delete (list e)))
)

(defun TagWebMarkup (obj fileTag / en)
  (regapp "WEBIMAGEMARKUP")
  (setq en (vlax-vla-object->ename obj))
  (entmod (append (entget en) (list (list -3 (list "WEBIMAGEMARKUP" (cons 1000 fileTag))))))
)

(defun EnsureMarkupLinetype (/ ltName)
  ;; T when the markup linetype exists in this drawing. It isn't in BricsCAD's default.lin/iso.lin,
  ;; so when missing it's created straight into the LTYPE table from aerialView.json
  ;; markup.linetypeDef (same definition as the EVCS permit template).
  (setq ltName "ACANSTGL")
  (if (not (tblsearch "LTYPE" ltName))
    (entmake (list '(0 . "LTYPE") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLinetypeTableRecord")
                   (cons 2 ltName) '(70 . 0) (cons 3 "_ _ _ _ _") '(72 . 65)
                   (cons 73 2)
                   (cons 40 0.11811023622)
                   (cons 49 0.07874015748) '(74 . 0) (cons 49 -0.03937007874) '(74 . 0)))
  )
  (if (tblsearch "LTYPE" ltName) T nil)
)

(defun DrawImageMarkups (layoutName fileTag markups / blk img pts flat arr pl)
  ;; Web-drawn markups over the raster image whose file path contains fileTag. Each markup is
  ;; (closed x1 y1 x2 y2 ...) in image fractions — a rectangle (closed T, already squared and
  ;; possibly rotated in the web app) becomes ONE closed LWPOLYLINE, a line an open one. The
  ;; previous run's markups for this image are deleted first.
  (setq blk (vla-get-block (GetLayout layoutName)))
  (DeleteWebMarkupsFor blk fileTag "AcDbPolyline")
  (setq img (FindLayoutImageByFile blk fileTag))
  (if (and img markups)
    (progn
      (foreach m markups
        (setq pts (cdr m) flat nil)
        (while pts
          (setq flat (append flat (ImageFractionToPoint img (car pts) (cadr pts))))
          (setq pts (cddr pts))
        )
        (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
        (vlax-safearray-fill arr flat)
        (setq pl (vl-catch-all-apply 'vla-AddLightWeightPolyline (list blk arr)))
        (if (not (vl-catch-all-error-p pl))
          (progn
            (if (car m) (vla-put-Closed pl :vlax-true))
            (vl-catch-all-apply 'vla-put-Layer (list pl "0"))
            (vl-catch-all-apply 'vla-put-Color (list pl 5))
            (if (EnsureMarkupLinetype)
              (vl-catch-all-apply 'vla-put-Linetype (list pl "ACANSTGL"))
              (LogMsg "\n[IMAGE] Linetype ACANSTGL not found — markup left ByLayer")
            )
            (vl-catch-all-apply 'vla-put-LinetypeScale (list pl 1))
            (vl-catch-all-apply 'vla-put-Lineweight (list pl -1))
            (vl-catch-all-apply 'TagWebMarkup (list pl fileTag))
          )
        )
      )
      (LogMsg (strcat "\n[IMAGE] Drew " (itoa (length markups)) " markup(s) over " fileTag " on " layoutName))
    )
  )
  (princ)
)

(defun InsertImageMLeader (layoutName fileTag fx fy dx dy textString / blk img pt ml)
  ;; MLeader with its arrow on the image fraction (fx, fy) — the web app's Pin — and text offset
  ;; (dx, dy) inches from it. Replaces this image's MLeader from a previous run.
  (setq blk (vla-get-block (GetLayout layoutName)))
  (DeleteWebMarkupsFor blk fileTag "AcDbMLeader")
  (setq img (FindLayoutImageByFile blk fileTag))
  (if img
    (progn
      (setq pt (ImageFractionToPoint img fx fy))
      (InsertMLeaderAt layoutName (car pt) (cadr pt) (+ (car pt) dx) (+ (cadr pt) dy) textString)
      ;; InsertMLeaderAt just appended it, so it's the last MLeader in the block.
      (vlax-for ent blk (if (= (vla-get-objectname ent) "AcDbMLeader") (setq ml ent)))
      (if ml (vl-catch-all-apply 'TagWebMarkup (list ml fileTag)))
    )
    (LogMsg (strcat "\n[IMAGE] No " fileTag " image on " layoutName " for the MLeader pin"))
  )
  (princ)
)

(defun SetLayoutImagesFadeByFile (layoutName fileTag fade / f)
  ;; Sets Fade (0-100) on every raster image on the layout whose file path contains fileTag.
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f)))
          (vl-catch-all-apply 'vla-put-Fade (list ent (max 0 (min 100 fade))))
        )
      )
    )
  )
  (princ)
)

(defun InsertRasterImage (layoutName imagePath x y width / oldCtab oldCmdEcho)
  (if (findfile imagePath)
    (progn
      (setq oldCtab (getvar "CTAB"))
      (setq oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (vl-catch-all-apply 'setvar (list "IMAGEFRAME" 0)) ; aerialView.json imageFrame
           (command "._-IMAGEATTACH" imagePath (strcat (rtos x 2 6) "," (rtos y 2 6)) (rtos width 2 6) "0")
           ;; Accept defaults for any extra prompt so the image exists before callers look for it.
           (while (> (getvar "CMDACTIVE") 0) (command ""))
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (vl-catch-all-apply '(lambda () (setvar "CMDECHO" oldCmdEcho)))
      (LogMsg (strcat "\n[IMAGE] Attached '" imagePath "' on " layoutName " — verify placement; -IMAGEATTACH's prompt sequence can vary by version."))
    )
    (LogMsg (strcat "\n[IMAGE] MISSING: File not found — " imagePath))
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
;;              colAligns (LIST of INT, or nil) - one AutoCAD cell-alignment code (1-9) per
;;              column, applied to the header row and every data row; nil keeps the existing
;;              Middle Center default for every column (from src/config/tableFormats.json).
;;              mergeRanges (LIST of LIST of 4 INT, or nil) - (topRow bottomRow leftCol rightCol)
;;              tuples, 0-indexed from this table's own top-left, merged via vla-MergeCells after
;;              every cell is populated (same convention as InsertLoadScheduleTable's own
;;              mergeRanges) — e.g. the Conduit Schedule's CONDUCTOR/NEUTRAL/GROUND span for an
;;              "installed by others" row.
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData colAligns mergeRanges / acadObj doc layouts lay block pt tableObj i r c rowData val mr)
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
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))

       ;; Title/Header bold + Middle Center, Data regular + Middle Center — one shared formatter
       ;; instead of each table hand-rolling its own style/height/alignment calls.
       (FormatTableRows tableObj nil)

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

       ;; Per-column justification override (tableFormats.json) — applied to the header row and
       ;; every populated data row, after FormatTableRows' whole-table default so it wins.
       (if colAligns
         (progn
           (setq r 1)
           (while (< r numRows)
             (setq c 0)
             (foreach a colAligns
               (if (< c numCols) (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c a)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )

       ;; Merge every requested span (e.g. Conduit Schedule's CONDUCTOR/NEUTRAL/GROUND for an
       ;; "installed by others" row) — applied last so a failed merge still leaves readable (if
       ;; unmerged) text, same convention as InsertLoadScheduleTable's own mergeRanges.
       (if mergeRanges
         (progn
           (foreach mr mergeRanges
             (vl-catch-all-apply 'vla-MergeCells (list tableObj (nth 0 mr) (nth 1 mr) (nth 2 mr) (nth 3 mr)))
           )
           ;; Re-apply this row's real height — vla-MergeCells silently grows a merged row past
           ;; whatever SetRowHeight assigned it above, seemingly to its own larger internal
           ;; default. Mirrors the exact per-row formula set above for this same numRows case.
           (foreach mr mergeRanges
             (vl-catch-all-apply 'vla-SetRowHeight
               (list tableObj (nth 0 mr) (cond ((> numRows 3) 0.35) ((= numRows 3) (- height 0.7875)) (T (- height 0.4375))))
             )
           )
         )
       )
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLoadScheduleTable
;; Description: Mirrored double-column panel schedule (odd circuits left, even circuits right,
;;              Name/OCPD Rating/Poles merged across a multi-pole breaker's rows via
;;              vla-MergeCells) — the CAD-drawn equivalent of the web Load Schedule tab. Row 0 is
;;              the panel banner (title), row 1 is column headers, then dataRows, then
;;              summaryRows. mergeRanges are (topRow bottomRow leftCol rightCol) tuples, 0-indexed
;;              from this table's own top-left, applied after every cell is populated so the
;;              table still reads correctly even if a merge call fails on a given BricsCAD build.
;; UNVERIFIED: vla-MergeCells has not been run against a live BricsCAD session — confirm the
;;              merged cells (Name/OCPD Rating/Poles spans, and the two summary-row colspans)
;;              render correctly before relying on this for a real submittal set.
;; Arguments:   layoutName (STR), x/y (REAL) - insertion point.
;;              width/height (REAL) - total table size.
;;              numRows/numCols (INT) - total grid dimensions (title+header+data+summary).
;;              bannerText (STR) - row 0 title.
;;              columnHeaders (LIST of STR) - row 1.
;;              dataRows (LIST of LIST of STR) - rows 2..2+N-1.
;;              summaryRows (LIST of LIST of STR) - final 3 rows.
;;              mergeRanges (LIST of LIST of 4 INT) - cells to merge after population.
;; Returns:     None
;; ==========================================================================
(defun InsertLoadScheduleTable (layoutName x y width height numRows numCols bannerText columnHeaders dataRows summaryRows mergeRanges drawDivider / acadObj doc layouts lay block pt tableObj i r c rowData val allRows mr realHeight lineY)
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

       ;; Row 0 = title (taller), every other row an even share of what's left
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (setq r 1)
       (while (< r numRows)
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (/ (- height 0.4375) (float (1- numRows)))))
         (setq r (1+ r))
       )

       ;; Table style — Title/Header bold + Middle Center, Data regular + Middle Center (shared
       ;; formatter, same convention as InsertCustomTableAt)
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (FormatTableRows tableObj nil)

       ;; Title (row 0)
       (vla-SetText tableObj 0 0 bannerText)

       ;; Header row (row 1)
       (setq c 0)
       (foreach h columnHeaders
         (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj 1 c h)))
         (setq c (1+ c))
       )

       ;; Data rows + summary rows, back-to-back starting at row 2
       (setq allRows (append dataRows summaryRows))
       (setq r 2)
       (foreach rowData allRows
         (if (< r numRows)
           (progn
             (setq c 0)
             (foreach val rowData
               (if (and (< c numCols) (/= val "")) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )

       ;; Merge every multi-pole breaker's Name/OCPD Rating/Poles span and the two summary-row
       ;; colspans — applied last so a failed merge still leaves readable (if unmerged) text.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-MergeCells (list tableObj (nth 0 mr) (nth 1 mr) (nth 2 mr) (nth 3 mr)))
       )

       ;; Re-apply row height to every merged row — vla-MergeCells silently grows a row (most
       ;; visibly the full-width NOTE row, merged 0..numCols-1 in one shot) past whatever
       ;; SetRowHeight assigned it above, seemingly to its own larger internal default. Redone
       ;; here, after merging, so the merge can't have the last word on how tall these rows end
       ;; up — same target height as every other row, no bigger.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj (nth 0 mr) (/ (- height 0.4375) (float (1- numRows)))))
       )

       ;; Divider line 1" below this table's REAL bottom edge — measured off the table object
       ;; itself (Table.Height) rather than trusting the same "numRows * row height" estimate
       ;; that built it, so a row BricsCAD auto-grows taller than its SetRowHeight call (e.g. a
       ;; long wrapped NOTE row) still leaves exactly a 1" gap instead of the line drifting off
       ;; wherever the estimate assumed the table would end. Only actually DRAWN when drawDivider
       ;; is T — the last Load Schedule table on a sheet, with nothing cascading below it, passes
       ;; nil so no stray line is left sitting in the empty space above the sheet border.
       (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
       (if (vl-catch-all-error-p realHeight) (setq realHeight height))
       (setq lineY (- y realHeight 1.0))
       (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
       ;; *CascadeY* (global, deliberately not localized above) — "the Y ready for whatever
       ;; cascades next", 1" below the line just drawn. Read by the Voltage Drop Title/Table
       ;; placement further down this same generated script (see their own comments) so they
       ;; chain off this table's REAL rendered position instead of a separate pre-computed
       ;; estimate that could drift from it.
       (setq *CascadeY* (- lineY 1.0))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLoadScheduleDividerAt
;; Description: (Re)draws the divider line 1" below an ALREADY-EXISTING Load Schedule table at
;;              (x,y), and advances *CascadeY* the same way InsertLoadScheduleTable's own
;;              trailing divider does. Needed because that divider is drawn INSIDE
;;              InsertLoadScheduleTable, which a plain MAIN re-run skips entirely once
;;              CustomTableAtCoordinateExists says the table is already there — without this,
;;              a sheet whose tables were inserted before the divider-line feature existed would
;;              never get the missing lines added on a later regen. drawDivider (T/nil) mirrors
;;              InsertLoadScheduleTable's own flag — nil erases a stale line near this Y without
;;              redrawing it, for the last table on a sheet with nothing cascading below it.
;; Arguments:   layoutName (STR), x/y (REAL) - the table's own insertion point, drawDivider (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawLoadScheduleDividerAt (layoutName x y drawDivider / acadObj doc lay block tableObj ent insPt realHeight lineY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq tableObj nil)
  (vlax-for ent block
    (if (and (not tableObj) (= (vla-get-objectname ent) "AcDbTable"))
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt)) (equal (car insPt) x 0.01) (equal (cadr insPt) y 0.01))
          (setq tableObj ent)
        )
      )
    )
  )
  (if tableObj
    (progn
      (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
      (if (vl-catch-all-error-p realHeight) (setq realHeight 0.0))
      (setq lineY (- y realHeight 1.0))
      (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
      (setq *CascadeY* (- lineY 1.0))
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
;; FUNCTION: SetBlockAttributeTexts
;; Description: Sets attribute text on a block reference from a list of (tag . value) pairs
;;              (from the symbol's attribute templates in sldSymbols.json, resolved in lispGenerator.ts).
;;              Matches by TagString case-insensitively; a pair whose tag isn't found in the
;;              block is silently skipped (not every block has every mapped attribute).
;; ==========================================================================
(defun SetBlockAttributeTexts (blockRef attrPairs / attribs tag val found)
  (cond
    ((not (and blockRef (vlax-property-available-p blockRef 'HasAttributes) (= (vla-get-HasAttributes blockRef) :vlax-true)))
     (LogMsg "\n[SLD-ATTR] SKIPPED: block has no attributes (HasAttributes is false) — attributeMap entries were configured but this block instance has none.")
    )
    (t
     (setq attribs nil)
     (vl-catch-all-apply '(lambda () (setq attribs (vlax-safearray->list (vlax-variant-value (vla-getattributes blockRef))))))
     (foreach pair attrPairs
       (setq tag (strcase (car pair)))
       (setq val (cdr pair))
       (setq found nil)
       (foreach attRef attribs
         (if (and (not found) (= (strcase (vla-get-TagString attRef)) tag))
           (progn
             (vl-catch-all-apply '(lambda () (vla-put-TextString attRef val)))
             (setq found T)
             (LogMsg (strcat "\n[SLD-ATTR] OK: set '" tag "' = '" val "'."))
           )
         )
       )
       (if (not found)
         (LogMsg (strcat "\n[SLD-ATTR] MISSING: tag '" tag "' not found on this block — check the exact Tag name in the Block Editor (attributeMap key must match exactly, case-insensitive)."))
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
            (progn
              (vl-catch-all-apply 'vla-put-Value (list prop (vlax-make-variant propValue vlax-vbString)))
              (setq matchFound T)
            )
          )
        )
      )
      ;; Setting a dynamic property's Value via COM doesn't force the block's displayed
      ;; geometry to redraw — without this it can visually keep showing whatever state it
      ;; last had (e.g. always looks like the default/last option), even though the value
      ;; underneath was actually set correctly.
      (if matchFound
        (progn
          (vl-catch-all-apply 'vla-Update (list vlaObj))
          (vl-catch-all-apply 'vla-Regen (list (vla-get-ActiveDocument (vlax-get-acad-object)) 1))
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
(defun InsertLayoutBlocks (layoutName / name y1 y2 y3 y4 h1 h2 h3 y_map h_map y_notes h_notes tbRef scopeTable infoTable labels r c gt label)
  (setq name (strcase layoutName))
  ;; Universal Sheet Border & Right Title Block Divider Line on ALL Sheets
  (DrawSheetBorderRect layoutName 0.3750 0.3750 35.6250 23.6250)
  (DrawVerticalLineAt layoutName 32.1250 0.3750 23.6250)
  (EraseElementAtCoordinate layoutName 0.3750 23.6250)

  (if (= name "G-02")
    (progn
      (DrawLineOnLayoutIfMissing layoutName 10.9583 23.6250 10.9583 0.3750)
      (DrawLineOnLayoutIfMissing layoutName 21.5417 23.6250 21.5417 0.3750)
    )
  )

  (cond
    ((= name "G-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "COVER SHEET" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "G-01")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (setq tbRef (InsertBlockAt layoutName "TITLE BLOCK" 5.8750 23.6250 1.0000))
     (if tbRef
       (vl-catch-all-apply 'vla-put-XScaleFactor (list tbRef 0.8264))
     )
     (InsertSheetCatalogTable layoutName)
     (EraseElementAtCoordinate layoutName 0.3750 0.3750)
     (setq y_map 21.1250)
     (InsertSimpleTitledBoxAt layoutName 5.8750 y_map 19.1875 11.0000 "LOCATION MAP" nil nil)
     (InsertRasterImage layoutName "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/g-01-location-map.png" 5.8750 (- y_map 11.0000) 19.1875)
     (FillLayoutImagesByFile layoutName "g-01-location-map.png" 5.8750 (- y_map 11.0000) 19.1875 10.5625)
     (SetLayoutImagesFadeByFile layoutName "g-01-location-map.png" 50)
     (DrawImageMarkups layoutName "g-01-location-map.png" (list ))
     ;; MLeader: EVCS Location label on the Location Map's Pin
     (InsertImageMLeader layoutName "g-01-location-map.png" 0.48009 0.54857 0.6375 0.5875 "PROPOSED EVCS LOCATION")
     (setq h_map 11.0000)
     
     (setq y_notes (- y_map h_map))
     (setq h_notes (- y_notes 0.3750))
     (InsertSimpleTitledBoxAt layoutName 5.8750 y_notes 9.59375 h_notes "GENERAL NOTES" nil T)
     (AddNumberedNotesToLayout layoutName (list (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;1.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;THESE NOTES SET MINIMUM STANDARDS FOR CONSTRUCTION. THE DRAWINGS GOVERN OVER THESE NOTES TO THE EXTENT SHOWN.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;2.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ALL WORK SHALL CONFORM TO THE MINIMUM STANDARDS OF THE FOLLOWING: LOCAL BUILDING CODE, LOCAL ELECTRICAL CODE, ANY OTHER REGULATING AGENCIES THAT HAVE AUTHORITY OVER ANY PORTION OF THE WORK AND THOSE CODES AND STANDARDS LISTED IN THESE DRAWINGS AND IN THE AGREEMENT.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;3.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ALL MATERIAL AND EQUIPMENT SHALL BE INSTALLED IN STRICT ACCORDANCE WITH THE MANUFACTURER'S RECOMMENDATIONS AND THE NEC.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;4.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ALL ELECTRICAL WORK AND INSTALLATION TO BE COMPLETED BY A QUALIFIED PERSONNEL, ADJUSTED, ALIGNED AND TESTED BY THE CONTRACTOR AS REQUIRED TO PRODUCE THE INTENDED PERFORMANCE.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;5.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;BEFORE THE COMMENCEMENT OF ANY WORK, EACH TRADE SHALL VERIFY EXISTING CONDITIONS OF ANY DISCREPANCIES TO THAT WHICH IS SHOWN IN THESE DRAWINGS, INCLUDING BUT NOT LIMITED TO DIMENSIONS OF THE WORK AREA, STRUCTURE, EXISTING ELECTRICAL SERVICE, CONDUITS PATHS, OBSTRUCTIONS, ACCESSIBILITY ISSUES, AND WORKING CLEARANCES.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;6.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;UNLESS INDICATED AS EXISTING (E), ALL PROPOSED MATERIALS AND EQUIPMENT ARE NEW.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;7.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ALL EQUIPMENT SHALL BE MOUNTED AS SHOWN. WHERE DETAILS ARE NOT PROVIDED, THE SUBCONTRACTOR SHALL USE DILIGENT EFFORTS TO MOUNT EQUIPMENT SUCH THAT IT WILL BE CLEAN, LEVEL AND SOLID.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;8.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ALL SURFACES SHALL BE PATCHED AND PAINTED AROUND NEW DEVICES AND EQUIPMENT TO MATCH EXISTING FINISHES.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;9.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;UPON COMPLETION OF WORK, THE CONTRACTORS SHALL THOROUGHLY CLEAN ALL EXPOSED EQUIPMENT IN ACCORDANCE WITH MANUFACTURER'S RECOMMENDATIONS. REMOVE ALL LABELS AND ANY DEBRIS, CRATING OR CARTONS AND LEAVE THE INSTALLATION FINISHED AND READY FOR OPERATION.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;10.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;THE CONTRACTOR SHALL COORDINATE THE INSTALLATION OF ITEMS WITH THE OWNER OR GENERAL CONTRACTOR FURNISHED EQUIPMENT DELIVERY SCHEDULE TO PREVENT UNNECESSARY DELAYS IN THE TOTAL WORK.}" 0)) 5.87500 (- y_notes 0.6375) 9.59375 0.1200 1.50 (list 0.3000 0.7000 0.8500 1.2000 0.4000) 0.1800)
     (InsertSimpleTitledBoxAt layoutName 15.46875 y_notes 9.59375 h_notes "ENGINEERING SCOPE OF WORK" nil T)
     (AddNumberedNotesToLayout layoutName (list (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;1.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;ILLUMINE INTERNATIONAL INC. HAS ONLY PROVIDED DRAFTING SERVICES FOR THE PERMIT   DRAWINGS. NO ACTUAL ENGINEERING WORK, ENGINEERING REVIEW OR ENGINEERING APPROVAL HAS BEEN CONDUCTED BY ILLUMINE INTERNATIONAL INC UNLESS NOTED OTHERWISE.}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;2.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;WHEN A PROFESSIONAL ENGINEER APPROVES AND SEALS THE DESIGN FOR COMPONENTS OF THEIR RESPECTIVE DISCIPLINE (STRUCTURAL/ELECTRICAL) SHOWN ON THESE PERMIT DRAWINGS, HE/SHE:}" 0) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;a.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;TAKES FULL DIRECT CONTROL OF THE ENGINEERED DESIGN.}" 1) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;b.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;IS GIVEN ACCESS TO PERSONALLY SUPERVISE AND RECTIFY ANY ASPECT OF THE ENGINEERED DESIGN.}" 1) (list "{\\fVerdana|b0|i0|c0|p34;\\pxqj;c.}" "{\\fVerdana|b0|i0|c0|p34;\\pxqj;HAS FULLY ACCEPTED RESPONSIBILITY FOR THE ENGINEERED DESIGN.}" 1)) 15.46875 (- y_notes 0.6375) 9.59375 0.1200 1.50 (list 0.3000 0.7000 0.8500 1.2000 0.4000) 0.1800)
     (setq y1 21.1250)
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y1))
       (InsertCustomTableAt layoutName "{\\fVerdana|b1;LOCATION INFORMATION}" 25.0625 y1 7.0625 3.375 9 3 (list 2.96875 0.3000 3.79375) nil nil nil nil)
     )
     (setq h1 (GetTableHeightOrFallback layoutName 25.0625 y1 3.375))
     
     ;; Format LOCATION INFORMATION table (2 columns: Label, Details) with hidden inside gridlines
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y1))
     (if infoTable
       (progn
         ;; Title + 8 rows (Site Coordinates..Utility). A table drawn before the EV charger rows
         ;; were dropped still has 12 rows — delete the extras so it matches.
         (if (> (vla-get-Rows infoTable) 9) (vl-catch-all-apply 'vla-DeleteRows (list infoTable 9 (- (vla-get-Rows infoTable) 9))))
         ;; Set row 1 type to Data row
         (vl-catch-all-apply 'vla-SetRowType (list infoTable 1 4))
         ;; Title bold (re-set so existing tables update); row 1 is a header row, so force its cells to the regular style
         (vla-SetText infoTable 0 0 "{\\fVerdana|b1;LOCATION INFORMATION}")
         (setq c 0)
         (while (<= c 2)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list infoTable 1 c "Notes"))
           (setq c (1+ c))
         )
         
         (vla-SetText infoTable 1 0 "SITE COORDINATES")
         (vla-SetText infoTable 1 1 ":")
         (vla-SetText infoTable 1 2 "37.315875, -121.969804")
         (vla-SetText infoTable 2 0 "ADDRESS")
         (vla-SetText infoTable 2 1 ":")
         (vla-SetText infoTable 2 2 "3900 MOORPARK AVE")
         (vla-SetText infoTable 3 0 "CITY")
         (vla-SetText infoTable 3 1 ":")
         (vla-SetText infoTable 3 2 "SAN JOSE")
         (vla-SetText infoTable 4 0 "STATE")
         (vla-SetText infoTable 4 1 ":")
         (vla-SetText infoTable 4 2 "CA")
         (vla-SetText infoTable 5 0 "ZIP")
         (vla-SetText infoTable 5 1 ":")
         (vla-SetText infoTable 5 2 "95117")
         (vla-SetText infoTable 6 0 "COUNTY")
         (vla-SetText infoTable 6 1 ":")
         (vla-SetText infoTable 6 2 "")
         (vla-SetText infoTable 7 0 "PERMITTING AUTHORITY")
         (vla-SetText infoTable 7 1 ":")
         (vla-SetText infoTable 7 2 "")
         (vla-SetText infoTable 8 0 "UTILITY")
         (vla-SetText infoTable 8 1 ":")
         (vla-SetText infoTable 8 2 "")
         
         ;; Hide every gridline on rows 1-8, then restore only the outer perimeter.
         ;; SetCellGridVisibility takes an AcCellEdgeMask (1=top 2=right 4=bottom 8=left);
         ;; SetGridVisibility2 (fallback) takes an AcGridLineType mask (1=top 4=bottom 8=left 32=right, 63=all).
         ;; Table-level first (gridLineTypes rowTypes vis): hide inside H+V (18) on header+data rows (5),
         ;; plus header-bottom (4 on 4) and data-top (1 on 1) — the row 1/row 2 boundary.
         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 18 5 :vlax-false))
         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 4 4 :vlax-false))
         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 1 1 :vlax-false))
         (defun _infoEdge (r c cellMask gridMask vis)
           (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable r c cellMask vis))
           (vl-catch-all-apply 'vla-SetGridVisibility2 (list infoTable r c gridMask vis))
         )
         (setq r 1)
         (while (<= r 8)
           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))
           (setq c 0)
           (while (<= c 2)
             (_infoEdge r c 15 63 :vlax-false)
             (setq c (1+ c))
           )
           (setq r (1+ r))
         )
         (setq c 0)
         (while (<= c 2)
           (_infoEdge 1 c 1 1 :vlax-true)
           (_infoEdge 8 c 4 4 :vlax-true)
           (setq c (1+ c))
         )
         (setq r 1)
         (while (<= r 8)
           (_infoEdge r 0 8 8 :vlax-true)
           (_infoEdge r 2 2 32 :vlax-true)
           (setq r (1+ r))
         )
         (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))
         (vl-catch-all-apply 'vla-Update (list infoTable))
       )
     )
     
     (setq y2 (- y1 h1))
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y2))
     (if infoTable (vl-catch-all-apply 'vla-delete (list infoTable)))
     (InsertSimpleTitledBoxAt layoutName 25.0625 y2 7.0625 5.3750 "APPLICABLE CODES AND COMPLIANCE" "{\\fVerdana|b0|i0|c0|p34;NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE\\P2023 NATIONAL ELECTRICAL CODE (NEC)\\P2021 INTERNATIONAL BUILDING CODE (IBC)\\P2021 INTERNATIONAL FIRE CODE (IFC)\\P2010 ADA STANDARDS FOR ACCESSIBLE DESIGN (ADAS)\\PADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS}" nil)
     (StyleMText *LastTitledBoxBody* 0.1200 1.50)
     (setq h2 5.3750)
     
     (setq y3 (- y2 h2))
     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))
     (if scopeTable (vl-catch-all-apply 'vla-delete (list scopeTable)))
     (InsertCustomTableAt layoutName "{\\fVerdana|b1;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 4.9875 14 2 (list 2.96875 4.09375) (list "NO OF EVCS" "2") (list (list "EVCS MFG. & MODEL" "XCHARGE") (list "EVCS MOUNTING" "PEDESTAL MOUNTED") (list "ELECTRICAL SERVICE" "NEW") (list "PEDESTAL QTY." "1") (list "BOLLARD QTY" "2") (list "SIGNAGE QTY" "2") (list "NO OF ACCESSIBLE EVCS" "1") (list "ASCE" "ASCE/SEI 7-16") (list "WIND SPEED" "123MPH") (list "SNOW LOAD" "9PSF") (list "WIND EXPOSURE CAT." "B") (list "RISK CATEGORY" "II")) nil nil)
     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))
     
     ;; Populate PROJECT SCOPE OF WORK table dynamic rows
     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))
     (if scopeTable
       (progn
         (setq r 1)
         (while (<= r 13)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list scopeTable r 0 "Notes"))
           (vl-catch-all-apply 'vla-SetCellTextStyle (list scopeTable r 1 "Notes"))
           (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable r 0 4))
           (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable r 1 4))
           (setq r (1+ r))
         )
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
     (InsertSimpleTitledBoxAt layoutName 25.0625 y4 7.0625 (- y4 0.3750) "VICINITY MAP" nil T)
     (InsertRasterImage layoutName "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/g-01-vicinity-map.png" 25.0625 0.3750 7.0625)
     (FillLayoutImagesByFile layoutName "g-01-vicinity-map.png" 25.0625 0.3750 7.0625 (- y4 0.8125))
     (SetLayoutImagesFadeByFile layoutName "g-01-vicinity-map.png" 0)
     (DrawImageMarkups layoutName "g-01-vicinity-map.png" (list ))
     ;; -----------------------------------------------------------------------------------
     ;; MLeader: EVCS Location label in Vicinity Map detail area
     (InsertImageMLeader layoutName "g-01-vicinity-map.png" 0.49574 0.51844 0.6375 0.5875 "PROPOSED EVCS LOCATION")
    )
    ((= name "G-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "GENERAL NOTES" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "G-02")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (setq *G02StackY* 23.3750)
     (AddStackedTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LGENERAL NOTES\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi-2.727,l2.727,qj,t2.727;1.	ALL OUTDOOR EQUIPMENT SHALL BE NEMA 3R RATED.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	ALL EQUIPMENT SHALL BE PROPERLY GROUNDED AND BONDED IN ACCORDANCE WITH NEC ARTICLE 250.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	EQUIPMENT DISCONNECTING MEANS SHALL HAVE RATINGS SUFFICIENT FOR THE MAXIMUM CIRCUIT CURRENT, VOLTAGE, AND AVAILABLE FAULT CURRENT. THE DISCONNECTING MEANS SHALL SIMULTANEOUSLY DISCONNECT ALL CURRENT-CARRYING CONDUCTORS THAT ARE NOT SOLIDLY GROUNDED WHICH IT IS CONNECTED TO AND SHALL BE OPERABLE WITHOUT EXPOSING THE OPERATOR TO ANY ENERGIZED PARTS OF THE DISCONNECT.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	ALL CONDUCTORS EXPOSED TO WEATHER SHALL BE LISTED AND IDENTIFIED FOR USE IN DIRECT SUNLIGHT. [NEC 310.10(D)]\\P\\pxi-2.727,l2.727,qj,t2.727;5.	ALL GROUNDED CONDUCTORS SHALL BE PROPERLY COLOR IDENTIFIED AS WHITE OR GRAY.\\P\\pxi-2.727,l2.727,qj,t2.727;6.	EACH SOURCE CONNECTION SHALL BE MADE AT A DEDICATED CIRCUIT BREAKER OR FUSIBLE DISCONNECTING MEANS.\\P\\pxi-2.727,l2.727,qj,t2.727;7.	FLEXIBLE, FINE-STRANDED CABLES SHALL BE TERMINATED ONLY WITH TERMINALS, LUGS, DEVICES OR CONNECTOR IN ACCORDANCE WITH NEC 110.14.\\P\\pxi-2.727,l2.727,qj,t2.727;8.	CONNECTORS SHALL BE OF LATCHED OR LOCKING TYPE. CONNECTORS THAT ARE READILY ACCESSIBLE AND OPERATING AT OVER 30 VOLTS DC OR 15 VOLTS AC SHALL REQUIRE TOOL TO OPEN AND MARKED \"DO NOT DISCONNECT UNDER LOAD\" OR \"NOT FOR CURRENT INTERRUPTING\".\\P\\pxi-2.727,l2.727,qj,t2.727;9.	GROUNDING ELECTRODE CONDUCTOR WILL BE CONTINUOUS.\\P\\pxi-2.727,l2.727,qj,t2.727;10.	EQUIPMENT PROPOSED TO BE MOUNTED ON EXTERIOR WALLS ARE TO MAINTAIN CLEARANCE TO OPERABLE WINDOWS PER MANUFACTURERS RECOMMENDATION AND CODE.}" 0.5000 0.1100 10.0000 1.50 0.2500)
     (AddStackedTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LEQUIPMENT\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi-2.727,l2.727,qj,t2.727;1.	DANGER, WARNING, AND CAUTION LABELS SHALL BE PROVIDED AS REQUIRED BY NESC, OR OSHA STANDARDS ON EQUIPMENT ENCLOSURES, DOORS, ACCESS PLATES, AND BARRIERS. LABEL ALL MEDIUM VOLTAGE EQUIPMENT WITH THE OPERATING VOLTAGE.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	ALL OPENINGS INTO EQUIPMENT SHALL BE SEALED WITH GALVANIZED STEEL PLATE OR SCREEN TO PREVENT INSECTS AND RODENTS FROM ENTERING.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	ALL CONDUCTORS SHALL BE ROUTED TO MAINTAIN ACCESS TO INDICATORS, VALVES, SAMPLE PORTS, SWITCHES, TAP CHANGES, FUSE WELLS, AND OTHER COMPONENTS AND ACCESSORIES REQUIRING OPERATOR ACCESS.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	INSTALL BOLLARDS AS PER PLAN.\\P\\pxi0,l0,ql;}" 0.5000 0.1100 10.0000 1.50 0.2500)
     (AddStackedTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LWIRING AND WIRING METHODS\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi-2.727,l2.727,qj,t2.727;1.	ALL FIELD WIRING THAT IS NOT COLOR-CODED SHALL BE TAGGED AT BOTH ENDS WITH PERMANENT WIRE MARKERS TO IDENTIFY POLARITY AND GROUND.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	FLEXIBLE METAL CONDUIT IS SUITABLE FOR INSTALLATION IN DRY LOCATIONS; SHOULD IT BE EMPLOYED, SUPPORTS WILL BE NO MORE THAN 12 INCHES FROM BOXES (JUNCTION BOX, CABINETS, OR CONDUIT FITTING) AND NO MORE THAN 48 INCHES APART.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	LIQUID-TIGHT FLEXIBLE METAL AND NON-METALLIC CONDUIT IS SUITABLE FOR INSTALLATION IN WET AND DRY LOCATIONS. SHOULD IT BE EMPLOYED, SUPPORTS WILL BE NO MORE THAN 12 INCHES FROM BOXES (JUNCTION BOX, CABINETS, OR CONDUIT FITTING) AND NO MORE THAN 36 INCHES APART.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	PVC CONDUIT AND FITTINGS SHALL NOT BE USED ON EXPOSED TO DIRECT SUNLIGHT. WHEN USED IN ACCEPTABLE LOCATION CONDUIT SHALL BE SCHEDULE 80 UV RESISTANT UNLESS NOTED OTHERWISE.\\P\\pxi-2.727,l2.727,qj,t2.727;5.	FUSED AND WIRED SUBJECT TO TEMPERATURE CONDITIONS GREATER THAN 100°F OR TRANSFORMER INRUSH CURRENT SHALL BE SIZED ACCORDINGLY.\\P\\pxi-2.727,l2.727,qj,t2.727;6.	ALL TERMINATIONS SHALL HAVE ANTI-OXIDANT COMPOUND AND BE TORQUED PER DEVICE LISTED OR MANUFACTURER'S RECOMMENDATION.\\P\\pxi-2.727,l2.727,qj,t2.727;7.	SPLIT BOLTS/SPLICED/CONNECTORS ARE PERMITTED ON THE AC CONDUCTORS AND SHALL BE INSULATED WITH APPROVED MEANS. SPLICES ON THE DC CONDUCTORS ARE NOT PERMITTED IN ANY LOCATION.}" 0.5000 0.1100 10.0000 1.50 0.2500)
     (AddStackedTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LGROUNDING:\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi-2.727,l2.727,qj,t2.727;1.	EQUIPMENT GROUNDING CONDUCTORS MAY BE COPPER OR ALUMINUM.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	PARTS OF THE ELECTRICAL INSTALLATION TO BE GROUNDED AND BONDED SHALL INCLUDE, BUT NOT BE LIMITED TO, ELECTRICAL EQUIPMENT, RACEWAYS, BOXES, CABINETS, AND OTHER NON-CURRENT CARRYING METAL PARTS OF THE WIRING SYSTEM, METAL CONDUIT, SWITCHGEAR, HOUSING AND NEUTRALS OF TRANSFORMERS, LIGHTING FIXTURES, AND PANEL DEVICES AS APPLICABLE TO EQUIPMENT INSTALLED ON THIS PROJECT.}" 0.5000 0.1100 10.0000 1.50 0.2500)
     (AddStackedTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LCONTRACTOR PROCEDURAL NOTES:\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi-2.727,l2.727,qj,t2.727;1.	THE CONTRACTOR IS RESPONSIBLE FOR THOROUGHLY INSPECTING THE SITE AND BECOMING FAMILIAR WITH ALL ASPECTS OF EXISTING CONDITIONS PRIOR TO COMMENCING CONSTRUCTION. IT IS THE CONTRACTOR'S RESPONSIBILITY TO CONFIRM THAT THE DRAWINGS AND SPECIFICATIONS ACCURATELY DEPICT AND ACCOUNT FOR THE EXISTING CONDITIONS. ANY LACK OF DETAIL REGARDING EXISTING CONDITIONS IN THE DRAWINGS OR SPECIFICATIONS DOES NOT RELIEVE THE CONTRACTOR FROM PROVIDING ANY MATERIALS OR PERFORMING ANY WORK REQUIRED BY THE DESIGN DOCUMENTATION.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	THE CONTRACTOR SHALL PROCURE ALL NECESSARY PERMITS PRIOR TO STARTING CONSTRUCTION.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	ANY DEFICIENCIES, ERRORS, INCONSISTENCIES, OR CONFLICTS BETWEEN OBSERVED FIELD CONDITIONS AND THOSE DEPICTED IN THE DESIGN DRAWINGS SHOULD BE NOTED. CONTRACTOR SHALL CONFIRM ALL DIMENSIONS WITH FIELD MEASUREMENTS PRIOR TO STARTING WORK AND REPORT ANY DISCREPANCIES TO ENGINEER OF RECORD.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	THE CONTRACTOR SHALL REVIEW ALL CIVIL, ARCHITECTURAL, AND MECHANICAL DRAWINGS AND COORDINATE THE ELECTRICAL WORK WITH THE OTHER TRADES. IF CONFLICTS, DISCREPANCIES, OR DEFICIENCIES ARE FOUND WHICH REQUIRE REVISIONS TO THE CONTRACT DOCUMENTS, THE CONTRACTOR SHALL IMMEDIATELY NOTIFY THE ENGINEER OF RECORD. BEFORE PROCEEDING WITH THE INSTALLATION, CONTRACTOR MUST OBTAIN WRITTEN DIRECTION ON ANY REQUIRED MODIFICATIONS TO THE DESIGN.\\P\\pxi-2.727,l2.727,qj,t2.727;5.	THE CONTRACTOR SHALL INSTALL SYSTEM INTERCONNECTION AS REQUIRED BY UTILITY INTERCONNECTION STANDARDS.\\P\\pxi-2.727,l2.727,qj,t2.727;6.	ANY CHANGES TO OR DEVIATIONS FROM THE DESIGN MADE PRIOR TO THE RECEIPT OF WRITTEN APPROVAL BY THE ENGINEER OF RECORD ARE DONE AT THE CONTRACTOR'S SOLE RISK. THE CONTRACTOR SHALL SUBMIT WRITTEN REQUESTS FOR INFORMATION (RFI) FOR ANY DISCREPANCIES OR PROPOSED CHANGES. RFI'S WILL INCLUDE DETAILED SUBMITTAL FOR REVIEW AND APPROVAL BY THE ENGINEER OF RECORD.\\P\\pxi-2.727,l2.727,qj,t2.727;7.	IT IS THE CONTRACTOR'S RESPONSIBILITY TO RECEIVE, STORE, AND SECURE ALL EQUIPMENT PRIOR TO AND DURING INSTALLATION.}" 0.5000 0.1100 10.0000 1.50 0.2500)
     (InsertBorderlessListTableAt layoutName 11.2500 23.4050 "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL ABBREVIATION:\\l}" "ELECTRICAL ABBREVIATION:" nil 0.1800 0.1800 0.1200 0.0300 0.0500
       (list
         (list "ACP" "ACCUMULATION PANEL")
         (list "A, AMP" "AMPERE")
         (list "AF" "AMP FRAME")
         (list "AIC" "AMPERE INTERRUPTING CAPACITY")
         (list "APPROX" "APPROXIMATE(LY)")
         (list "AL" "ALUMINUM")
         (list "AWG" "AMERICAN WIRE GAUGE")
         (list "BLDG" "BUILDING")
         (list "CB" "CIRCUIT BREAKER")
         (list "CONC" "CONCRETE")
         (list "Cu" "COPPER")
         (list "CT" "CURRENT TRANSFORMER")
         (list "DIA" "DIAMETER")
         (list "DISC" "DISCONNECT")
         (list "(E)" "EXISTING")
         (list "EC" "ELECTRICAL CONTRACTOR")
         (list "EMT" "ELECTRICAL METALLIC TUBING")
         (list "EM" "EMERGENCY")
         (list "ENC" "ENCLOSURE, ENCLOSED")
         (list "EV" "ELECTRIC VEHICLE")
         (list "EVCS" "ELECTRIC VEHICLE CHARGING STATION")
         (list "FMC" "FLEXIBLE METAL CONDUIT")
         (list "G, GND" "GROUND OR GROUNDING")
         (list "GA" "GALVANIZED")
         (list "GFCI" "GROUND FAULT CIRCUIT INTERRUPTER")
         (list "IN" "INCHES")
         (list "J, JB" "JUNCTION BOX")
         (list "KCMIL" "THOUSAND CIRCULAR MILS")
         (list "KV" "KILOVOLT")
         (list "KVA" "KILOVOLT - AMPERE")
         (list "KW" "KILOWATT")
         (list "MAX" "MAXIMUM")
         (list "MCB" "MAIN CIRCUIT BREAKER")
         (list "MDP" "MAIN DISTRIBUTION PANEL")
         (list "MSP" "MAIN SERVICE PANEL")
         (list "MFR" "MANUFACTURER")
         (list "MH" "MANHOLE")
         (list "MIN" "MINIMUM")
         (list "MLO" "MAIN LUGS ONLY")
         (list "N, NEUT" "NEUTRAL")
         (list "(N)" "NEW")
         (list "NEC" "NATIONAL ELECTRICAL CODE")
         (list "NEMA" "NATIONAL ELECTRICAL MANUFACTURERS ASSOCIATION")
         (list "NTS" "NOT TO SCALE")
         (list "OCPD" "OVERCURRENT PROTECTIVE DEVICE")
         (list "OH" "OVERHEAD")
         (list "P" "POLE")
         (list "PT" "POTENTIAL TRANSFORMER")
         (list "PVC" "POLYVINYL CHLORIDE")
         (list "RMC" "RIGID METAL CONDUIT")
         (list "SCH" "SCHEDULE")
         (list "SP" "SPARE")
         (list "TX, XFMR" "TRANSFORMER")
         (list "TB" "TERMINAL BLOCK")
         (list "TBD" "TO BE DETERMINED")
         (list "TYP" "TYPICAL")
         (list "UG" "UNDERGROUND")
         (list "UON" "UNLESS OTHERWISE NOTED")
       ))
     (StackAfterLastTable 0.2500)
     (InsertLegendTableAt layoutName 11.0625 *G02TableY* "{\\fVerdana|b1|i0|c0|p34;\\LLEGEND:\\l}" "LEGEND:" 0.1200 0.3516 0.6000 0.3000 0.0300 0.0500 9.9375
       (list
         (list (list "LEG_EQUIPMENT" "EQUIPMENT" nil (list 1.0000 1.0000 (list (list "P" T nil nil (list -0.4500 -0.4500 0.4500 -0.4500 0.4500 0.4500 -0.4500 0.4500)) (list "T" 0.0000 0.0000 0.3600 "XX" 8)) "LEG-EQUIPMENT" 7)) (list "LEG_OBSTRUCTION" "OBSTRUCTION" nil (list 1.0000 1.0000 (list (list "P" nil 8 nil (list -0.4500 0.4500 -0.4500 -0.4500 0.4500 -0.4500 0.4500 0.4500)) (list "L" -0.4500 0.4500 0.4500 0.4500 30)) "LEG-OBSTRUCTION" 7)) (list "LEG_TRANSFORMER" "TRANSFORMER" nil (list 2.1000 1.9000 (list (list "P" T nil nil (list -1.0000 -0.9110 1.0000 -0.9110 1.0000 0.9110 -1.0000 0.9110)) (list "P" nil nil nil (list -0.8890 0.0000 -0.2540 0.0000)) (list "P" nil nil nil (list 0.2860 0.0000 0.8890 0.0000)) (list "A" -0.2540 0.5140 0.1710 270.0000 90.0000 nil) (list "A" -0.2540 0.1710 0.1710 270.0000 90.0000 nil) (list "A" -0.2540 -0.1710 0.1710 270.0000 90.0000 nil) (list "A" -0.2540 -0.5140 0.1710 270.0000 90.0000 nil) (list "A" 0.2860 0.5140 0.1710 90.0000 270.0000 nil) (list "A" 0.2860 0.1710 0.1710 90.0000 270.0000 nil) (list "A" 0.2860 -0.1710 0.1710 90.0000 270.0000 nil) (list "A" 0.2860 -0.5140 0.1710 90.0000 270.0000 nil)) "LEG-TRANSFORMER" 7)) (list "LEG_METER" "METER" nil (list 1.0000 1.0000 (list (list "C" 0.0000 0.0000 0.4500 nil nil) (list "T" 0.0000 0.0000 0.3600 "M" nil)) "LEG-METER" 7)) (list "LEG_SWITCH" "SWITCH" nil (list 2.0000 0.8000 (list (list "L" -0.9000 0.0000 -0.4200 0.0000 nil) (list "C" -0.3800 0.0000 0.0400 nil nil) (list "C" 0.3800 0.0000 0.0400 nil nil) (list "L" 0.3500 0.0200 -0.1500 0.3600 nil) (list "L" 0.4200 0.0000 0.9000 0.0000 nil)) "LEG-SWITCH" 7)) (list "LEG_SAFETY_BOLLARD" "SAFETY BOLLARD" nil (list 1.0000 1.0000 (list (list "C" 0.0000 0.0000 0.4200 2 2)) "LEG-SAFETY-BOLLARD" 7)))
         (list (list "LEG_DRIVEWAY" "DRIVE WAY" nil (list 2.0000 0.6000 (list (list "L" -0.8000 0.0000 0.8000 0.0000 8)) "LEG-DRIVEWAY" 7)) (list "LEG_SETBACK" "SETBACK" nil (list 2.0000 0.6000 (list (list "L" -0.8000 0.0000 0.8000 0.0000 nil)) "LEG-SETBACK" 7)) (list "LEG_CONDUIT_AG" "CONDUIT RUN (ABOVE GROUND)" nil (list 2.0000 0.6000 (list (list "L" -0.8500 0.0000 -0.2500 0.0000 nil) (list "L" 0.2500 0.0000 0.8500 0.0000 nil)) "LEG-CONDUIT-AG" 7)) (list "LEG_CONDUIT_UG" "CONDUIT RUN (UNDERGROUND)" nil (list 2.0000 0.6000 (list (list "L" -0.9500 0.0000 -0.6900 0.0000 nil) (list "L" -0.5300 0.0000 -0.2700 0.0000 nil) (list "L" -0.1100 0.0000 0.1500 0.0000 nil) (list "L" 0.3100 0.0000 0.5700 0.0000 nil) (list "L" 0.7300 0.0000 0.9500 0.0000 nil)) "LEG-CONDUIT-UG" 7)) (list "LEG_CIRCUIT_BREAKER" "CIRCUIT BREAKER" nil (list 2.0000 0.8000 (list (list "L" -0.9000 0.0000 -0.3400 0.0000 nil) (list "C" -0.3000 0.0000 0.0400 nil nil) (list "C" 0.3000 0.0000 0.0400 nil nil) (list "A" 0.0000 0.0200 0.2700 15.0000 165.0000 nil) (list "L" 0.3400 0.0000 0.9000 0.0000 nil)) "LEG-CIRCUIT-BREAKER" 7)) (list "LEG_SIGNAGE" "SIGNAGE (LOCATION)" nil (list 2.0000 0.9000 (list (list "L" -0.9000 -0.3000 0.9000 -0.3000 nil) (list "C" 0.0000 0.0500 0.3500 nil nil)) "LEG-SIGNAGE" 7)) (list "LEG_ISA_VAN_SIGNAGE" "ISA AND VAN ACCESSIBLE SIGNAGE (LOCATION)" nil (list 2.0000 0.9000 (list (list "L" -0.9000 -0.3000 0.9000 -0.3000 3) (list "C" 0.0000 0.0500 0.3500 3 nil)) "LEG-ISA-VAN-SIGNAGE" 7)))
         (list (list "LEG_WHEEL_STOPS" "WHEEL STOPS" nil (list 2.0000 0.6000 (list (list "P" T 8 nil (list -0.8500 -0.1500 0.8500 -0.1500 0.8500 0.1500 -0.8500 0.1500))) "LEG-WHEEL-STOPS" 7)) (list "LEG_PROPERTY_LINE" "PROPERTY LINE" nil (list 2.0000 0.6000 (list (list "L" -0.9500 0.0000 -0.6900 0.0000 4) (list "L" -0.5300 0.0000 -0.2700 0.0000 4) (list "L" -0.1100 0.0000 0.1500 0.0000 4) (list "L" 0.3100 0.0000 0.5700 0.0000 4) (list "L" 0.7300 0.0000 0.9500 0.0000 4)) "LEG-PROPERTY-LINE" 7)) (list "LEG_PEDESTAL" "PEDESTAL" nil (list 1.0000 1.0000 (list (list "C" 0.0000 0.0000 0.4200 8 9)) "LEG-PEDESTAL" 7)) (list "LEG_LEVEL2_EV" "LEVEL 2 EV CHARGER" nil (list 2.0000 1.0000 (list (list "P" T 5 5 (list -0.9000 -0.4500 0.9000 -0.4500 0.9000 0.4500 -0.9000 0.4500))) "LEG-LEVEL2-EV" 7)) (list "LEG_FUSE" "FUSE" nil (list 2.0000 0.8000 (list (list "L" -0.9000 0.0000 -0.4600 0.0000 nil) (list "C" -0.4200 0.0000 0.0400 nil nil) (list "A" -0.1900 0.0000 0.1900 0.0000 180.0000 nil) (list "A" 0.1900 0.0000 0.1900 180.0000 360.0000 nil) (list "C" 0.4200 0.0000 0.0400 nil nil) (list "L" 0.4600 0.0000 0.9000 0.0000 nil)) "LEG-FUSE" 7)))
       ))
     (StackAfterLastTable 0.2500)
     (InsertKeyTableAt layoutName 11.0625 *G02TableY* nil "GENERAL CONDUCTOR INSULATION KEY" nil 0.2903 0.1200 0.0300 0.0500 5.1875
       (list
         (list "S" "DC CONDUCTORS" "" 0.2903)
         (list "D" "POSITIVE (UNGROUNDED)" "RED" 0.2903)
         (list "D" "NEGATIVE (UNGROUNDED)" "BLACK" 0.2903)
         (list "S" "208Y/120V OR 240V AC CONDUCTORS" "" 0.2903)
         (list "D" "PHASE A" "BLACK" 0.2903)
         (list "D" "PHASE B" "RED (SEE NOTE)" 0.2903)
         (list "D" "PHASE C" "BLUE" 0.2903)
         (list "D" "NEUTRAL" "WHITE OR GRAY" 0.2903)
         (list "D" "GROUND" "GREEN OR BARE Cu" 0.2903)
         (list "S" "480Y/277V AC CONDUCTORS" "" 0.2903)
         (list "D" "PHASE A" "BROWN" 0.2903)
         (list "D" "PHASE B" "ORANGE" 0.2903)
         (list "D" "PHASE C" "YELLOW" 0.2903)
         (list "D" "NEUTRAL" "WHITE OR GRAY" 0.2903)
         (list "D" "GROUND" "GREEN OR BARE Cu" 0.2903)
         (list "S" "600Y/347V AC CONDUCTORS" "" 0.2903)
         (list "D" "PHASE A" "BLACK" 0.2903)
         (list "D" "PHASE B" "RED" 0.2903)
         (list "D" "PHASE C" "PINK" 0.2903)
         (list "D" "NEUTRAL" "WHITE OR GRAY" 0.2903)
         (list "D" "GROUND" "GREEN OR BARE Cu" 0.2903)
         (list "N" "{\\fVerdana|b1|i0|c0|p34;NOTE:} ON THREE PHASE HIGH LEG DELTA SYSTEMS, HIGH LEG MUST BE ORANGE, AS PER REQUIRED BY NFPA 70." "" 0.5500)
       ))
     (StackAfterLastTable 0.2500)
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LELECTRIC VEHICLE CHARGING STATION NOTES:\\l}\\P{\\fVerdana|b0|i0|c0|p34;\\pxi0,l0,ql;{\\fVerdana|b1|i0|c0|p34;\\LACCESSIBLE ROUTES :\\l}\\P\\pxi-2.727,l2.727,qj,t2.727;1.	VEHICLE SPACES AND ACCESS AISLES SHALL BE DESIGNED SO THAT WHEN THE VEHICLE SPACE IS OCCUPIED THE REQUIRED CLEAR WIDTH OF ADJACENT ACCESSIBLE ROUTES IS NOT OBSTRUCTED. A CURB, WHEEL STOP, BOLLARDS OR OTHER BARRIER SHALL BE PROVIDED IF REQUIRED TO PREVENT ENCROACHMENT OF VEHICLES OVER THE REQUIRED CLEAR WIDTH OF ADJACENT ACCESSIBLE ROUTES.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	VEHICLE SPACES AND ACCESS AISLES SHALL BE DESIGNED SO THAT PERSONS USING THEM ARE NOT REQUIRED TO TRAVEL BEHIND VEHICLE SPACES OR PARKING SPACES OTHER THAN THE VEHICLE SPACE IN WHICH THEIR VEHICLE HAS BEEN LEFT TO CHARGE.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	EVCS SHALL BE DESIGNED SO ACCESSIBLE ROUTES ARE NOT OBSTRUCTED BY CABLES OR OTHER ELEMENTS.\\P\\pxi0,l0,ql;{\\fVerdana|b1|i0|c0|p34;\\LVEHICLE SPACES :\\l}\\P\\pxi-2.727,l2.727,qj,t2.727;1.	VEHICLE SPACES SERVING VAN ACCESSIBLE, STANDARD ACCESSIBLE, AMBULATORY AND DRIVE-UP EVCS SHALL BE 216 INCHES (5486 MM) LONG MINIMUM. ALL VEHICLE SPACES SHALL BE MARKED TO DEFINE THEIR WIDTH.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	VEHICLE SPACES SERVING VAN ACCESSIBLE EVCS SHALL BE 144 INCHES (3658 MM) WIDE MINIMUM AND SHALL HAVE AN ADJACENT ACCESS AISLE.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	VEHICLE SPACES SERVING STANDARD ACCESSIBLE EVCS SHALL BE 108 INCHES (2743 MM) WIDE MINIMUM AND SHALL HAVE AN ADJACENT ACCESS AISLE.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	VEHICLE SPACES SERVING AMBULATORY EVCS SHALL BE 120 INCHES (3048 MM) WIDE MINIMUM AND SHALL NOT BE REQUIRED TO HAVE AN ADJACENT ACCESS AISLE.\\P\\pxi-2.727,l2.727,qj,t2.727;5.	VEHICLE SPACES SERVING DRIVE-UP EVCS SHALL BE 204 INCHES (5182 MM) WIDE MINIMUM AND SHALL NOT BE REQUIRED TO HAVE AN ADJACENT ACCESS AISLE.\\P\\pxi0,l0,ql;{\\fVerdana|b1|i0|c0|p34;\\LACCESS AISLE :\\l}\\P\\pxi-2.727,l2.727,qj,t2.727;1.	ACCESS AISLES SHALL ADJOIN AN ACCESSIBLE ROUTE. TWO VEHICLE SPACES OR ONE PARKING SPACE AND ONE ELECTRIC VEHICLE CHARGING SPACE SHALL BE PERMITTED TO SHARE A COMMON ACCESS AISLE. ACCESS AISLES SHALL BE 60 INCHES (1524 MM) WIDE MINIMUM AND SHALL EXTEND THE FULL REQUIRED LENGTH OF THE VEHICLE SPACES THEY SERVE.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	ACCESS AISLES AT VEHICLE SPACES SHALL NOT OVERLAP THE VEHICULAR WAY AND MAY BE PLACED ON EITHER SIDE OF THE VEHICLE SPACE THEY SERVE EXCEPT FOR VAN ACCESSIBLE SPACES WHICH SHALL HAVE ACCESS AISLES LOCATED ON THE PASSENGER SIDE OF THE VEHICLE SPACES.\\P\\pxi-2.727,l2.727,qj,t2.727;3.	ACCESS AISLES AT VEHICLE SPACES SHALL BE MARKED WITH A PAINTED BORDERLINE AROUND THEIR PERIMETER. THE AREA WITHIN THE BORDERLINES SHALL BE MARKED WITH HATCHED LINES A MAXIMUM OF 36 INCHES (914 MM) ON CENTER. THE COLOR OF THE BORDERLINES, HATCHED LINES AND LETTERS SHALL CONTRAST WITH THAT OF THE SURFACE OF THE ACCESS AISLE. THE BLUE COLOR REQUIRED FOR IDENTIFICATION OF ACCESS AISLES FOR ACCESSIBLE PARKING SHALL NOT BE USED. ACCESS AISLE MARKINGS MAY EXTEND BEYOND THE MINIMUM REQUIRED LENGTH.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	THE WORDS \"NO PARKING\" SHALL BE PAINTED ON THE SURFACE WITHIN EACH ACCESS AISLE IN LETTERS A MINIMUM OF 12 INCHES (305 MM) IN HEIGHT AND LOCATED TO BE VISIBLE FROM THE ADJACENT VEHICULAR WAY.\\P\\pxi0,l0,ql;{\\fVerdana|b1|i0|c0|p34;\\LIDENTIFICATION SIGNS :\\l}\\P\\pxi-2.727,l2.727,qj,t2.727;1.	EVCS IDENTIFICATION SIGNS SHALL BE PROVIDED.\\P\\pxi-2.727,l2.727,qj,t2.727;2.	IDENTIFICATION SIGNS SHALL BE RETRO REFLECTIVE WITH A MINIMUM AREA OF 70 SQUARE INCHES (45 161 MM2).\\P\\pxi-2.727,l2.727,qj,t2.727;3.	REQUIRED IDENTIFICATION SIGNS SHALL BE VISIBLE FROM THE EVCS IT SERVES. SIGNS SHALL BE PERMANENTLY POSTED EITHER IMMEDIATELY ADJACENT TO THE VEHICLE SPACE OR WITHIN THE PROJECTED VEHICLE SPACE WIDTH AT THE HEAD END OF THE VEHICLE SPACE. SIGNS IDENTIFYING VAN ACCESSIBLE VEHICLE SPACES SHALL CONTAIN THE DESIGNATION \"VAN ACCESSIBLE.\" SIGNS SHALL BE 60 INCHES (1525 MM) MINIMUM ABOVE THE FINISH FLOOR OR GROUND SURFACE MEASURED TO THE BOTTOM OF THE SIGN. SIGNS LOCATED WITHIN A CIRCULATION PATH SHALL BE 80 INCHES (2032 MM) MINIMUM ABOVE THE FINISH FLOOR OR GROUND SURFACE MEASURED TO THE BOTTOM OF THE SIGN. SIGNS MAY ALSO BE PERMANENTLY POSTED ON A WALL AT THE INTERIOR END OF THE VEHICLE SPACE.\\P\\pxi-2.727,l2.727,qj,t2.727;4.	EVCS VEHICLE SPACES SHALL PROVIDE SURFACE MARKING STATING \"EV CHARGING ONLY\" IN LETTERS 12 INCHES (305 MM) HIGH MINIMUM. THE CENTERLINE OF THE TEXT SHALL BE A MAXIMUM OF 6 INCHES (152 MM) FROM THE CENTERLINE OF THE VEHICLE SPACE AND ITS LOWER CORNER AT, OR LOWER SIDE ALIGNED WITH, THE END OF THE VEHICLE SPACE LENGTH.}" 21.6250 23.3750 0.1100 9.5)
     (StyleMText *LastAddedText* 0.1100 1.50)
    )
    ((= name "A-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "SITE PLAN" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "A-01")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (DrawRectIfMissing layoutName 0.3750 0.3750 32.1250 23.6250)
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;SCALE: 1\" = 20'}" 1.0000 1.0000 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-BackgroundFill (list *LastAddedText* :vlax-true)))
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LSITE PLAN:\\l}" 0.6250 23.1875 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-BackgroundFill (list *LastAddedText* :vlax-true)))
    )
    ((= name "E-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "ENLARGED SITE PLAN" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "E-01")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (DrawLineOnLayoutIfMissing layoutName 6.0000 23.6250 6.0000 0.3750)
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LENLARGED EVCS SITE PLAN:\\l}" 6.2500 23.0000 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (InsertNotesMTextAt layoutName "NOTE:" (list "SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM.") 0.6250 23.0000 5.0000)
    )
    ((= name "E-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "MOUNTING DETAILS" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "E-02")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
    )
    ((= name "E-03")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "ELECTRICAL DIAGRAM AND CALCULATIONS" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "E-03")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL DIAGRAM AND CALCULATIONS\\l}" 0.6250 23.1875 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (InsertNotesMTextAt layoutName "NOTE:" (list "SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM.") 0.6250 22.5000 9.5000)
     (InsertWireCalculation layoutName (list 0.6250 7.5000 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1):\\l}" "\n"
      "CONDUCTORS AND CONDUIT TO BE INSTALLED BY UTILITY AND SHALL BE INSTALLED PER UTILITY STANDARDS AND REQUIREMENTS" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 2) (Cu):\\l}" "\n"
      "MAX AC OUTPUT CURRENT = 40A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 1.00 X 1.00 X 55A = 55A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - {\\fVerdana|b1|i0|c0|p34;8 AWG}, 75%%dC RATED = 50A" "\n"
      "50A > 40A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 55A > 40A, AND {\\fVerdana|b1|i0|c0|p34;8 AWG} IS SUFFICIENT"))
     (if (not (CustomTableAtCoordinateExists layoutName 10.6250 7.0000))
       (InsertCustomTableAt layoutName "{\\fVerdana|b1;CONDUIT SCHEDULE}" 10.6250 7.0000 19.0625 1.4875 4 6 (list 1.7000 2.5000 3.0638 3.7446 3.7446 4.3095) (list "TAG ID" "PARALLEL RUNS" "CONDUIT SIZE" "CONDUCTOR" "NEUTRAL" "GROUND") (list (list "1" "1" "2\" PVC" "(CONDUCTORS AND CONDUIT TO BE INSTALLED BY UTILITY AND SHALL BE INSTALLED PER UTILITY STANDARDS AND REQUIREMENTS)" "" "") (list "2" "1" "1/2\" PVC" "(2) 8 AWG THHN/THWN-2 (Cu)" "NONE" "(1) 10 AWG THHN/THWN-2 (Cu)")) nil (list (list 2 2 3 5)))
     )
     (InsertOcpdCalculation layoutName (list 0.6250 8.2500 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LOCPD FOR EV CHARGER:\\l}" "\n"
      "=(CHARGER RATED CURRENT (A)) X 1.25 [PER 625.41]" "\n"
      "=(32) X 1.25 = 40.00A = 40A OCPD" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LOCPD FOR EV DISTRIBUTION PANEL:\\l}" "\n"
      "=(CHARGER RATED CURRENT (A) X NO. OF CHARGERS) X 1.25 [PER 625.41]" "\n"
      "=(32 X 5) X 1.25 = 200.00A = 200A OCPD LOAD CALCULATIONS"))
     (DrawLineOnLayoutIfMissing layoutName 0.3750 7.9375 32.0625 7.9375)
     (DrawLineOnLayoutIfMissing layoutName 10.0000 7.9375 10.0000 0.3125)
    )
    ((= name "E-03.1")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "LOAD CALCULATIONS AND VOLTAGE DROP" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "E-03.1")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LLOAD CALCULATIONS\\l}" 1.3750 22.8750 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 21.5000))
       (InsertLoadScheduleTable layoutName 1.3750 21.5000 29.6875 3.4375 11 13 "(N) 200A EV DISTRIBUTION PANEL - 208Y/120V - 3PH - 4W" (list "CIRCUIT" "NAME" "OCPD RATING" "POLES" "CONNECTED LOAD" "A" "B" "C" "CONNECTED LOAD" "POLES" "OCPD RATING" "NAME" "CIRCUIT") (list (list "1" "EV-CHARGER 01" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 02" "2") (list "3" "EV-CHARGER 01" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 02" "4") (list "5" "EV-CHARGER 03" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 04" "6") (list "7" "EV-CHARGER 03" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 04" "8") (list "9" "EV-CHARGER 05" "40A" "2" "3,328" "" "3,328" "" "-" "-" "-" "-" "-") (list "11" "EV-CHARGER 05" "40A" "2" "3,328" "" "" "3,328" "-" "-" "-" "-" "-")) (list (list "{\\fVerdana|b1|i0|c0|p34;CONNECTED LOAD (VA)}" "" "" "" "" "13,312" "9,984" "9,984" "{\\fVerdana|b1|i0|c0|p34;TOTAL DEMAND (VA)}" "" "" "41,600" "") (list "{\\fVerdana|b1|i0|c0|p34;DEMAND LOAD (VA)}" "" "" "" "" "16,640" "12,480" "12,480" "{\\fVerdana|b1|i0|c0|p34;TOTAL DEMAND (A)}" "" "" "115.47" "") (list "{\\fVerdana|b1|i0|c0|p34;LINE CURRENT (A)}" "" "" "" "" "138.67" "104.00" "104.00" "{\\fVerdana|b1|i0|c0|p34;MAX LINE CURRENT (A)}" "" "" "138.67" "")) (list (list 2 3 1 1) (list 2 3 2 2) (list 2 3 3 3) (list 2 3 11 11) (list 2 3 10 10) (list 2 3 9 9) (list 4 5 1 1) (list 4 5 2 2) (list 4 5 3 3) (list 4 5 11 11) (list 4 5 10 10) (list 4 5 9 9) (list 6 7 1 1) (list 6 7 2 2) (list 6 7 3 3) (list 8 8 0 4) (list 8 8 8 10) (list 8 8 11 12) (list 9 9 0 4) (list 9 9 8 10) (list 9 9 11 12) (list 10 10 0 4) (list 10 10 8 10) (list 10 10 11 12)) T)
       (DrawLoadScheduleDividerAt layoutName 1.3750 21.5000 T)
     )
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LVOLTAGE DROP CALCULATIONS\\l}" 1.3750 *CascadeY* 0.1562316886 9.5)
     (EnsureTextStyleNotes)
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "Notes")))
     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* 0.0000)))
     (setq *CascadeY* (- *CascadeY* 1.0))
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 *CascadeY*))
       (InsertCustomTableAt layoutName "{\\fVerdana|b1;AC VOLTAGE DROP CALCULATION}" 1.3750 *CascadeY* 29.6875 2.1875 6 12 (list 3.7000 3.7000 1.3000 1.6000 1.6000 2.6000 2.9000 1.9000 2.6000 2.6000 2.5000 2.6875) (list "SOURCE" "TERMINATION" "TAG" "CURRENT" "VOLTAGE" "#SET OF PARALLEL CONDUCTOR" "CONDUCTOR" "CONDUCTOR MATERIAL" "RESISTANCE AT 75 DEG C" "RESISTANCE AT 2%DB" "MAX CONDUCTOR LENGTH(ft)" "%V.DROP") (list (list "TRANSFORMER" "EV DISTRIBUTION PANEL" "1" "160 A" "208V" "1" "3/0 AWG" "CU" "0.000082" "0.000072" "50 FT" "0.48%") (list "EV DISTRIBUTION PANEL" "EV CHARGER 01-05" "2" "32 A" "208V" "1" "4 AWG" "CU" "0.000310" "0.000273" "300 FT" "2.18%") (list "" "" "" "" "" "" "" "" "" "" "{\\fVerdana|b1|i0|c0|p34;MAX VOLTAGE DROP}" "2.66%") (list "" "" "" "" "" "" "" "" "" "" "{\\fVerdana|b1|i0|c0|p34;AVERAGE VOLTAGE DROP}" "2.66%")) nil (list (list 4 4 0 9) (list 5 5 0 9)))
     )
    )
    ((or (= name "SS") (= name "SS-01") (= name "SS"))
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 nil nil nil nil "SYSTEM INFORMATION" (list "{\\fVerdana|b1|i0|c0|p34;(2) XCHARGE} {\\fVerdana|b0|i0|c0|p34;EV CHARGING STATIONS}" "") (list (list "WIND SPEED: 123MPH\\PSNOW LOAD: 9PSF\\PEXPOSURE CAT: B" "") (list "AHJ:CA" "") (list "UTILITY:-" "") (list "MIN. TEMP.: 0.1\\U+00B0C" "MAX. TEMP.: 28.6\\U+00B0C")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) (list nil 4 4 4 4 4) "ILLUMINE INTERNATIONAL INC.\\P1320 ARROW POINT DR, STE 501, #163\\PCEDAR PARK, TX 78613" (list "{\\fVerdana|b0|i0|c0|p34;\\H0.075;THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC. THE INFORMATION CONTAINED IN THIS DRAWING SHALL NOT BE DISCLOSED TO OTHERS WITHOUT THE WRITTEN CONSENT OF ILLUMINE INTERNATIONAL INC.}" "") (list (list "PAPER SIZE: 24\" X 36\"" "") (list "SPEC SHEETS" "") (list "DESIGNED BY/CHECKED BY:\\P-" "") (list "SCALE: AS NOTED" "REV:A") (list "DATE: 10/1/26" "SS")) (list (list 0 0 0 1) (list 1 1 0 1) (list 2 2 0 1) (list 3 3 0 1) (list 4 4 0 1)) (list 1.4533 0.7000 0.3500 0.7000 0.7000 0.3500 0.3500) (list 8 4 nil nil nil nil nil) "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/images/company-logo.png" 32.2050 4.2349 3.3400 0.6634)
     (InsertTitleBlockProjectAt layoutName 32.1250 4.9783 "EVCS PROJECT:" (list "EVCS PROJECT:ABC-0987-09" "CKE BRAIN" "3900 MOORPARK AVE, SAN JOSE, CA 95117" "37.315875, -121.969804" "REVISION HISTORY") (list "REV" "DATE" "DESCRIPTION") (list (list "A" "9/30/2026" "EVCS PERMIT PLAN") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "") (list "" "" "")) (list 0.5000 1.0000 2.0000) (list 0.2500 0.2500 0.2500 0.2500 0.2500 0.2500) 0.2500 0.1100 0.1100 "Notes")
    )
  )
  (princ)
)

;; Runs one SLD step; an error is logged as [SLD-EQ] FAILED with its message instead of
;; aborting the rest of the SLD (and of MAIN).
(defun SldStep (label fn / r)
  (setq r (vl-catch-all-apply fn nil))
  (if (vl-catch-all-error-p r)
    (LogMsg (strcat "\n[SLD-EQ] FAILED " label ": " (vl-catch-all-error-message r)))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldDiagram
;; Description: Draws the manual Equipment Details graph (E-03's sldEquipment) once into
;;              ModelSpace, then frames it with a paper-space viewport on E-03.
;; ==========================================================================
(defun InsertEquipmentSldDiagram ()
  (setq *SldNodeBBox* '())
  (EnsureLayerExists "E-SLD-SYMBOLS" 5)
  (EnsureLayerExists "E-SLD-WIRES" 4)
  (PurgeLayerEntities "E-SLD-SYMBOLS")
  (PurgeLayerEntities "E-SLD-WIRES")
  (LogMsg "\n[SLD-EQ] Placing 3 equipment node(s), touching directly — no wires...")
  (SldStep "define SLD_TRANSFORMER" '(lambda () (DefineWebSldBlock "SLD_TRANSFORMER" (list (list (list "L" -1.0000 0.0000 -0.6500 0.0000 (list nil nil nil)) (list "C" -0.2500 0.0000 0.4000 (list nil nil nil)) (list "C" 0.2500 0.0000 0.4000 (list nil nil nil)) (list "L" 0.6500 0.0000 1.0000 0.0000 (list nil nil nil))) (list (list "LABEL" 0.0000 0.6500 0.1200 "----" nil 0.0000) (list "RATING1" 0.0000 -0.7700 0.1200 "----" nil 0.0000) (list "RATING2" 0.0000 -0.9700 0.1200 "----" nil 0.0000))))))
  (SldStep "define SLD_PANEL" '(lambda () (DefineWebSldBlock "SLD_PANEL" (list (list (list "P" T (list 0.0720 3.4720 1.9760 3.4720 1.9760 -0.6400 0.0720 -0.6400) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "P" nil (list 0.0720 3.0480 1.9760 3.0480) (list 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.0240 3.0720 0.1040 "DISTRIBUTION PANEL" nil 0.0000 (list 7 nil nil)) (list "P" T (list 0.8720 3.0400 0.9680 3.0400 0.9680 2.9440 0.8720 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.9200 2.9600 0.0720 "A" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 0.9200 2.9440 0.9200 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 0.9200 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 0.9200 2.4240 0.0200 (list 7 7 nil)) (list "C" 0.9200 2.1040 0.0200 (list 7 7 nil)) (list "C" 0.9200 -0.4000 0.0240 (list 7 7 nil)) (list "P" T (list 1.0640 3.0400 1.1600 3.0400 1.1600 2.9440 1.0640 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.1120 2.9600 0.0720 "B" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 1.1120 2.9440 1.1120 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 1.1120 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 1.1120 2.4240 0.0200 (list 7 7 nil)) (list "C" 1.1120 2.1040 0.0200 (list 7 7 nil)) (list "C" 1.1120 -0.4000 0.0240 (list 7 7 nil)) (list "P" T (list 1.2560 3.0400 1.3520 3.0400 1.3520 2.9440 1.2560 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.3040 2.9600 0.0720 "C" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 1.3040 2.9440 1.3040 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 1.3040 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 1.3040 2.4240 0.0200 (list 7 7 nil)) (list "C" 1.3040 2.1040 0.0200 (list 7 7 nil)) (list "C" 1.3040 -0.4000 0.0240 (list 7 7 nil)) (list "P" nil (list -2.1520 0.1920 -0.9280 0.1920 -0.9280 4.1920 0.9200 4.1920 0.9200 3.4720) (list 0.0000 0.0000 0.0000 0.0000 0.0000) (list 250 nil nil)) (list "P" nil (list -2.1520 0.0000 -0.7520 0.0000 -0.7520 4.0080 0.8720 4.0080) (list 0.0000 0.0000 0.0000 0.0000) (list 1 nil nil)) (list "A" 0.9200 4.0080 0.0480 0.0000 180.0000 (list 1 nil nil)) (list "P" nil (list 0.9680 4.0080 1.1120 4.0080 1.1120 3.4720) (list 0.0000 0.0000 0.0000) (list 1 nil nil)) (list "P" nil (list -2.1520 -0.2000 -0.5520 -0.2000 -0.5520 3.8080 0.8720 3.8080) (list 0.0000 0.0000 0.0000 0.0000) (list 5 nil nil)) (list "A" 0.9200 3.8080 0.0480 0.0000 180.0000 (list 5 nil nil)) (list "P" nil (list 0.9680 3.8080 1.0640 3.8080) (list 0.0000 0.0000) (list 5 nil nil)) (list "A" 1.1120 3.8080 0.0480 0.0000 180.0000 (list 5 nil nil)) (list "P" nil (list 1.1600 3.8080 1.3040 3.8080 1.3040 3.4720) (list 0.0000 0.0000 0.0000) (list 5 nil nil)) (list "P" nil (list -2.1520 -0.4000 0.0880 -0.4000) (list 0.0000 0.0000) (list 9 nil nil)) (list "P" T (list 0.0880 -0.3440 0.2000 -0.3440 0.2000 -0.4560 0.0880 -0.4560) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.1440 -0.4320 0.0720 "N" nil 0.0000 (list 7 nil nil)) (list "P" T (list 0.0880 -0.4800 0.2000 -0.4800 0.2000 -0.5920 0.0880 -0.5920) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.1440 -0.5680 0.0720 "G" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 0.2000 -0.5360 2.1520 -0.5360) (list 0.0000 0.0000) (list 3 nil nil)) (list "P" nil (list 2.1520 -0.5360 2.1520 1.3200) (list 0.0000 0.0000) (list 8 nil nil)) (list "P" nil (list 0.1440 -0.5920 0.1440 -0.8560) (list 0.0000 0.0000) (list 7 nil nil)) (list "P" T (list 0.1040 -0.8560 0.1840 -0.8560 0.1680 -0.9680 0.1200 -0.9680) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" -0.4480 -0.8880 0.0720 "ELECTRODE" T 0.0000 (list 7 nil nil)) (list "T" 0.3120 -1.2000 0.1040 "SERIES EV CHARGING STATION" T 0.0000 (list 7 nil nil)) (list "T" 0.5680 2.2400 0.1040 "BREAKER" nil 90.0000 (list 7 nil nil))) (list (list "HEADER" 1.0240 3.2320 0.1040 "(----)----A EVCS" nil 0.0000) (list "NAME" 2.6720 3.9280 0.1040 "(----)----" nil 0.0000) (list "RATING" 2.6720 3.7680 0.1040 "----A,----, ----,NEMA 1" nil 0.0000) (list "LOCATION" 2.6720 3.6160 0.1040 "( EXTERIOR )" nil 0.0000) (list "BREAKER" 0.3920 2.2400 0.1040 "(1) ----A/3P" nil 90.0000) (list "GROUND" -0.4480 -0.7920 0.0720 "(----) GROUND" T 0.0000) (list "INSTALL" 0.3120 -0.8800 0.1040 "INSTALL (----) ----A/2P BREAKERS" T 0.0000) (list "NOTE" 0.3120 -1.0400 0.1040 "NOTE:FOR ----" T 0.0000) (list "MAINBREAKER" 0.3120 -1.3600 0.1040 "(1)----A/3P MAIN BREAKER" T 0.0000))))))
  (SldStep "define SLD_EV_CHARGER" '(lambda () (DefineWebSldBlock "SLD_EV_CHARGER" (list (list (list "L" -0.8000 0.0000 -0.4500 0.0000 (list nil nil nil)) (list "P" T (list -0.4500 -0.6000 0.4500 -0.6000 0.4500 0.6000 -0.4500 0.6000) (list 0 0 0 0) (list nil nil nil)) (list "T" 0.0000 0.0500 0.2000 "EV" nil 0.0000 (list nil nil nil)) (list "L" -0.2000 -0.3000 0.2000 -0.3000 (list nil nil nil)) (list "A" 0.2000 -0.4200 0.1200 270.0000 90.0000 (list nil nil nil))) (list (list "LABEL" 0.0000 0.7500 0.1200 "----" nil 0.0000) (list "RATING1" 0.0000 -0.8700 0.1200 "----" nil 0.0000) (list "RATING2" 0.0000 -1.0700 0.1200 "----" nil 0.0000))))))
  (SldStep "place transformer sld-1788773548049" '(lambda () (InsertEquipmentSldNode "sld-1788773548049" "transformer" "SLD_TRANSFORMER" 8.0000 "" 0 125 "3Ø 208Y/120V SECONDARY" "TRANSFORMER" nil 0.0000 0.0000 nil 0.0000 0.0000 (list (cons "LABEL" "(N)TRANSFORMER") (cons "RATING1" "75 KVA") (cons "RATING2" "----")))))
  (SldStep "place panel sld-1788773550289" '(lambda () (InsertEquipmentSldNode "sld-1788773550289" "panel" "SLD_PANEL" 0.0000 "sld-1788773548049" 0 125 "EVCS 3Ø 208Y/120V PANEL" "EV DISTRIBUTION PANEL" nil 0.0000 0.0000 nil 0.0000 0.0000 (list (cons "HEADER" "(N)200A EVCS") (cons "NAME" "(N)EV DISTRIBUTION PANEL") (cons "RATING" "200A,120/208V, 3PH,4W,NEMA 1") (cons "LOCATION" "( EXTERIOR )") (cons "BREAKER" "(1) 200A/3P") (cons "GROUND" "(N) GROUND") (cons "INSTALL" "INSTALL (5) ----A/2P BREAKERS") (cons "NOTE" "NOTE:FOR XCHARGE") (cons "MAINBREAKER" "(1)200A/3P MAIN BREAKER")))))
  (SldStep "place evCharger sld-1788773550745" '(lambda () (InsertEquipmentSldNode "sld-1788773550745" "evCharger" "SLD_EV_CHARGER" 0.0000 "sld-1788773550289" 0 125 "" "EV Charger 01-05" nil 0.0000 0.0000 nil 0.0000 0.0000 (list (cons "LABEL" "(N)EV CHARGER 01-05") (cons "RATING1" "32 A") (cons "RATING2" "1PH")))))
  (SldStep "E-03 viewport" '(lambda () (CreateEquipmentSldViewport "E-03" 8.0000 -20.0000 60.0000 0.6250 9.0000 31.0000 11.5000)))
  (LogMsg "\n[SLD-EQ] Done.")
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertSheetSld
;; Description: Draws the Equipment Details SLD directly on sheet E-03 (paper space), scaled
;;              into the coordinates.json e03Sld box — same blocks/attributes as the SLD tab.
;; ==========================================================================
(defun InsertSheetSld ()
  (if (not (LayoutExists "E-03"))
    (LogMsg "\n[SLD] SKIPPED: sheet E-03 not found.")
    (progn
    (EnsureLayerExists "E-SLD-SYMBOLS" 5)
    (EnsureLayerExists "E-SLD-WIRES" 4)
    (EnsureLayerExists "E-SLD-TEXT" 7)
    (PurgeLayerEntities "E-SLD-SYMBOLS")
    (PurgeLayerEntities "E-SLD-WIRES")
    (PurgeLayerEntities "E-SLD-TEXT")
    (SldStep "define SLD_TRANSFORMER" '(lambda () (DefineWebSldBlock "SLD_TRANSFORMER" (list (list (list "L" -1.0000 0.0000 -0.6500 0.0000 (list nil nil nil)) (list "C" -0.2500 0.0000 0.4000 (list nil nil nil)) (list "C" 0.2500 0.0000 0.4000 (list nil nil nil)) (list "L" 0.6500 0.0000 1.0000 0.0000 (list nil nil nil))) (list (list "LABEL" 0.0000 0.6500 0.1200 "----" nil 0.0000) (list "RATING1" 0.0000 -0.7700 0.1200 "----" nil 0.0000) (list "RATING2" 0.0000 -0.9700 0.1200 "----" nil 0.0000))))))
    (SldStep "define SLD_PANEL" '(lambda () (DefineWebSldBlock "SLD_PANEL" (list (list (list "P" T (list 0.0720 3.4720 1.9760 3.4720 1.9760 -0.6400 0.0720 -0.6400) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "P" nil (list 0.0720 3.0480 1.9760 3.0480) (list 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.0240 3.0720 0.1040 "DISTRIBUTION PANEL" nil 0.0000 (list 7 nil nil)) (list "P" T (list 0.8720 3.0400 0.9680 3.0400 0.9680 2.9440 0.8720 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.9200 2.9600 0.0720 "A" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 0.9200 2.9440 0.9200 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 0.9200 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 0.9200 2.4240 0.0200 (list 7 7 nil)) (list "C" 0.9200 2.1040 0.0200 (list 7 7 nil)) (list "C" 0.9200 -0.4000 0.0240 (list 7 7 nil)) (list "P" T (list 1.0640 3.0400 1.1600 3.0400 1.1600 2.9440 1.0640 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.1120 2.9600 0.0720 "B" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 1.1120 2.9440 1.1120 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 1.1120 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 1.1120 2.4240 0.0200 (list 7 7 nil)) (list "C" 1.1120 2.1040 0.0200 (list 7 7 nil)) (list "C" 1.1120 -0.4000 0.0240 (list 7 7 nil)) (list "P" T (list 1.2560 3.0400 1.3520 3.0400 1.3520 2.9440 1.2560 2.9440) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 1.3040 2.9600 0.0720 "C" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 1.3040 2.9440 1.3040 -0.4000) (list 0.0000 0.0000) (list 7 nil nil)) (list "A" 1.3040 2.2640 0.1600 90.0000 270.0000 (list 7 nil nil)) (list "C" 1.3040 2.4240 0.0200 (list 7 7 nil)) (list "C" 1.3040 2.1040 0.0200 (list 7 7 nil)) (list "C" 1.3040 -0.4000 0.0240 (list 7 7 nil)) (list "P" nil (list -2.1520 0.1920 -0.9280 0.1920 -0.9280 4.1920 0.9200 4.1920 0.9200 3.4720) (list 0.0000 0.0000 0.0000 0.0000 0.0000) (list 250 nil nil)) (list "P" nil (list -2.1520 0.0000 -0.7520 0.0000 -0.7520 4.0080 0.8720 4.0080) (list 0.0000 0.0000 0.0000 0.0000) (list 1 nil nil)) (list "A" 0.9200 4.0080 0.0480 0.0000 180.0000 (list 1 nil nil)) (list "P" nil (list 0.9680 4.0080 1.1120 4.0080 1.1120 3.4720) (list 0.0000 0.0000 0.0000) (list 1 nil nil)) (list "P" nil (list -2.1520 -0.2000 -0.5520 -0.2000 -0.5520 3.8080 0.8720 3.8080) (list 0.0000 0.0000 0.0000 0.0000) (list 5 nil nil)) (list "A" 0.9200 3.8080 0.0480 0.0000 180.0000 (list 5 nil nil)) (list "P" nil (list 0.9680 3.8080 1.0640 3.8080) (list 0.0000 0.0000) (list 5 nil nil)) (list "A" 1.1120 3.8080 0.0480 0.0000 180.0000 (list 5 nil nil)) (list "P" nil (list 1.1600 3.8080 1.3040 3.8080 1.3040 3.4720) (list 0.0000 0.0000 0.0000) (list 5 nil nil)) (list "P" nil (list -2.1520 -0.4000 0.0880 -0.4000) (list 0.0000 0.0000) (list 9 nil nil)) (list "P" T (list 0.0880 -0.3440 0.2000 -0.3440 0.2000 -0.4560 0.0880 -0.4560) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.1440 -0.4320 0.0720 "N" nil 0.0000 (list 7 nil nil)) (list "P" T (list 0.0880 -0.4800 0.2000 -0.4800 0.2000 -0.5920 0.0880 -0.5920) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" 0.1440 -0.5680 0.0720 "G" nil 0.0000 (list 7 nil nil)) (list "P" nil (list 0.2000 -0.5360 2.1520 -0.5360) (list 0.0000 0.0000) (list 3 nil nil)) (list "P" nil (list 2.1520 -0.5360 2.1520 1.3200) (list 0.0000 0.0000) (list 8 nil nil)) (list "P" nil (list 0.1440 -0.5920 0.1440 -0.8560) (list 0.0000 0.0000) (list 7 nil nil)) (list "P" T (list 0.1040 -0.8560 0.1840 -0.8560 0.1680 -0.9680 0.1200 -0.9680) (list 0.0000 0.0000 0.0000 0.0000) (list 7 nil nil)) (list "T" -0.4480 -0.8880 0.0720 "ELECTRODE" T 0.0000 (list 7 nil nil)) (list "T" 0.3120 -1.2000 0.1040 "SERIES EV CHARGING STATION" T 0.0000 (list 7 nil nil)) (list "T" 0.5680 2.2400 0.1040 "BREAKER" nil 90.0000 (list 7 nil nil))) (list (list "HEADER" 1.0240 3.2320 0.1040 "(----)----A EVCS" nil 0.0000) (list "NAME" 2.6720 3.9280 0.1040 "(----)----" nil 0.0000) (list "RATING" 2.6720 3.7680 0.1040 "----A,----, ----,NEMA 1" nil 0.0000) (list "LOCATION" 2.6720 3.6160 0.1040 "( EXTERIOR )" nil 0.0000) (list "BREAKER" 0.3920 2.2400 0.1040 "(1) ----A/3P" nil 90.0000) (list "GROUND" -0.4480 -0.7920 0.0720 "(----) GROUND" T 0.0000) (list "INSTALL" 0.3120 -0.8800 0.1040 "INSTALL (----) ----A/2P BREAKERS" T 0.0000) (list "NOTE" 0.3120 -1.0400 0.1040 "NOTE:FOR ----" T 0.0000) (list "MAINBREAKER" 0.3120 -1.3600 0.1040 "(1)----A/3P MAIN BREAKER" T 0.0000))))))
    (SldStep "define SLD_EV_CHARGER" '(lambda () (DefineWebSldBlock "SLD_EV_CHARGER" (list (list (list "L" -0.8000 0.0000 -0.4500 0.0000 (list nil nil nil)) (list "P" T (list -0.4500 -0.6000 0.4500 -0.6000 0.4500 0.6000 -0.4500 0.6000) (list 0 0 0 0) (list nil nil nil)) (list "T" 0.0000 0.0500 0.2000 "EV" nil 0.0000 (list nil nil nil)) (list "L" -0.2000 -0.3000 0.2000 -0.3000 (list nil nil nil)) (list "A" 0.2000 -0.4200 0.1200 270.0000 90.0000 (list nil nil nil))) (list (list "LABEL" 0.0000 0.7500 0.1200 "----" nil 0.0000) (list "RATING1" 0.0000 -0.8700 0.1200 "----" nil 0.0000) (list "RATING2" 0.0000 -1.0700 0.1200 "----" nil 0.0000))))))
    (SldStep "insert transformer" '(lambda () (InsertSheetSldBlock "E-03" "SLD_TRANSFORMER" 4.9442 13.8907 1.6005 (list (cons "LABEL" "(N)TRANSFORMER") (cons "RATING1" "75 KVA")))))
    (SldStep "insert panel" '(lambda () (InsertSheetSldBlock "E-03" "SLD_PANEL" 14.7906 13.8907 1.6005 (list (cons "HEADER" "(N)200A EVCS") (cons "NAME" "(N)EV DISTRIBUTION PANEL") (cons "RATING" "200A,120/208V, 3PH,4W,NEMA 1") (cons "LOCATION" "( EXTERIOR )") (cons "BREAKER" "(1) 200A/3P") (cons "GROUND" "(N) GROUND") (cons "INSTALL" "INSTALL (5) ----A/2P BREAKERS") (cons "NOTE" "NOTE:FOR XCHARGE") (cons "MAINBREAKER" "(1)200A/3P MAIN BREAKER")))))
    (SldStep "insert evCharger" '(lambda () (InsertSheetSldBlock "E-03" "SLD_EV_CHARGER" 27.6259 13.8907 1.6005 (list (cons "LABEL" "(N)EV CHARGER 01-05") (cons "RATING1" "32 A") (cons "RATING2" "1PH")))))
    (SldStep "wire" '(lambda () (DrawSheetSldWire "E-03" (list 6.5447 13.8907 11.3463 13.8907))))
    (SldStep "wire" '(lambda () (DrawSheetSldWire "E-03" (list 18.2349 13.8907 26.3455 13.8907))))
    (SldStep "tag" '(lambda () (DrawSheetSldTag "E-03" 10.1459 14.3708 0.2561 0.1921 "1")))
    (SldStep "tag" '(lambda () (DrawSheetSldTag "E-03" 24.3178 14.3708 0.2561 0.1921 "2")))
    (LogMsg "\n[SLD] Drew 3 equipment block(s) on E-03 at scale 1.601.")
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
  ;; CREATEVIEWPORTS (not LAYOUTCREATEVIEWPORT, which isn't a real BricsCAD sysvar and silently
  ;; no-ops behind vl-catch-all-apply) is the actual switch for "auto-add a viewport to every new
  ;; layout" — an app-level REGISTRY setting (On by default), not saved per-drawing, so this fix
  ;; sticks for the whole BricsCAD install going forward, not just this run. This is what was
  ;; letting BricsCAD keep re-adding a floating viewport to empty title-block sheets (SetupLayoutViewport
  ;; below only ever deletes it after the fact, one run at a time — it never stopped BricsCAD from
  ;; re-creating one the next time a user clicks that layout's tab).
  (vl-catch-all-apply 'setvar (list "CREATEVIEWPORTS" 0))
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
  (SetStandardDwgProp "Title" "CKE BRAIN")
  (SetStandardDwgProp "Subject" "EVCS DESIGN & SIZING")
  (SetStandardDwgProp "Author" "CAD AUTOMATION ENGINE")
  (SetStandardDwgProp "Comments" "3900 MOORPARK AVE, SAN JOSE, CA 95117")
  ;; Every scalar Input Tab / General Inputs field, pushed as its own DWG custom property on
  ;; every run (DWG_PROP_FIELDS in lispGenerator.ts) — any of them can be referenced anywhere in
  ;; the drawing via an AutoCAD FIELD (%<\AcVar CustomDocumentProperty.<PropName>>%), the same
  ;; pattern already used for MaxAmbientTemp in the Right Side Title Block + Wire Calculations,
  ;; without duplicating a value as independent literal text in more than one place.
  (SetCustomDwgProp "ProjectName" "CKE BRAIN")
  (SetCustomDwgProp "Address" "3900 MOORPARK AVE")
  (SetCustomDwgProp "City" "SAN JOSE")
  (SetCustomDwgProp "State" "CA")
  (SetCustomDwgProp "Zip" "95117")
  (SetCustomDwgProp "SiteCoordinates" "37.315875, -121.969804")
  (SetCustomDwgProp "County" "")
  (SetCustomDwgProp "PermittingAuthority" "")
  (SetCustomDwgProp "Utility" "")
  (SetCustomDwgProp "EVChargerName" "XCHARGE")
  (SetCustomDwgProp "EVChargerModel" "XCHARGE")
  (SetCustomDwgProp "Manufacturer" "XCHARGE")
  (SetCustomDwgProp "TransformerStatus" "New")
  (SetCustomDwgProp "TransformerRating" "75 KVA")
  (SetCustomDwgProp "TransformerPhase" "3PH")
  (SetCustomDwgProp "TransformerVoltage" "208Y/120V")
  (SetCustomDwgProp "MeterStatus" "")
  (SetCustomDwgProp "MeterRating" "")
  (SetCustomDwgProp "MeterPhase" "")
  (SetCustomDwgProp "MeterVoltage" "")
  (SetCustomDwgProp "CodeStandard" "NEC")
  (SetCustomDwgProp "NECYear" "")
  (SetCustomDwgProp "MaxAmbientTemp" "28.6")
  (SetCustomDwgProp "MinAmbientTemp" "0.1")
  (SetCustomDwgProp "CECYear" "")
  (SetCustomDwgProp "CBCYear" "")
  (SetCustomDwgProp "CFCYear" "")
  (SetCustomDwgProp "IBCYear" "")
  (SetCustomDwgProp "IFCYear" "")
  (SetCustomDwgProp "ADARequired" "Yes")
  (SetCustomDwgProp "NumEVCS" "2")
  (SetCustomDwgProp "EVCSMfgModel" "XCHARGE")
  (SetCustomDwgProp "EVCSMounting" "PEDESTAL MOUNTED")
  (SetCustomDwgProp "PedestalQty" "1")
  (SetCustomDwgProp "BollardQty" "2")
  (SetCustomDwgProp "SignageQty" "2")
  (SetCustomDwgProp "NumAccessibleEVCS" "1")
  (SetCustomDwgProp "ASCE" "ASCE/SEI 7-16")
  (SetCustomDwgProp "WindSpeed" "123MPH")
  (SetCustomDwgProp "SnowLoad" "9PSF")
  (SetCustomDwgProp "WindExposureCat" "B")
  (SetCustomDwgProp "RiskCategory" "II")
  (SetCustomDwgProp "ProjectNum" "ABC-0987-09")
  (SetCustomDwgProp "APN" "45635467")
  (SetCustomDwgProp "DesignerName" "")
  (SetCustomDwgProp "ReviewerName" "")
  (SetCustomDwgProp "RevType" "A")
  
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
  ;;     (AddTextToLayout "E-03.1" "LOAD CALCULATIONS AND VOLTAGE DROP" 18.0 12.0 1.5)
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
  (if (LayoutExists "G-01")
  (InsertBannerTableAt "G-01" 0.3750 23.6250 31.7500 (list "{\\fVerdana|b1|i0|c0|p34;\\H0.45;CKE BRAIN}\\P{\\fVerdana|b1|i0|c0|p34;\\H0.45;ELECTRIC VEHICLE CHARGING STATION}\\P{\\fVerdana|b1|i0|c0|p34;\\H0.45;3900 MOORPARK AVE, SAN JOSE, CA 95117}") (list 2.5000) (list "Notes") (list 0.4500))
)

  ;; 3b. Insert the Equipment Details SLD (manual graph, E-03) once into model space + viewport.
  ;; Guarded so an SLD failure is reported but never stops the rest of MAIN.
  (LogMsg "\n[SLD-EQ] Starting SLD...")
  (setq *SldResult* (vl-catch-all-apply 'InsertSheetSld nil))
  (if (vl-catch-all-error-p *SldResult*)
    (LogMsg (strcat "\n[SLD-EQ] FAILED: " (vl-catch-all-error-message *SldResult*)))
  )

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout — vla-delete on a Layout object has been flaky before in this
  ;; codebase (see the same caveat in DeleteExistingLayouts), so this verifies the delete actually
  ;; took instead of trusting a silently-swallowed vl-catch-all-apply, retries once (CTAB forced
  ;; back to G-01 first in case it drifted), and logs a WARNING to the verification report if it's
  ;; still there — so a leftover "CAD_Automation_Temp" tab shows up as a visible, diagnosable line
  ;; instead of a silent recurring mystery.
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (progn
      (vl-catch-all-apply 'vla-delete (list tempLay))
      (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
        (progn
          (vl-catch-all-apply '(lambda () (setvar "CTAB" "G-01")))
          (vl-catch-all-apply 'vla-delete (list tempLay))
          (if (GetLayout "CAD_Automation_Temp")
            (LogMsg "\n[LAYOUT] WARNING: Could not delete temporary layout 'CAD_Automation_Temp' after 2 attempts — it will show as an extra sheet tab. Close any floating viewport on it and delete it manually (right-click the tab > Delete), then re-run MAIN.")
          )
        )
      )
    )
  )

  ;; 6. Write the verification report (block imports, warnings from this run)
  (WriteVerificationReport)

  (princ "\n==================================================")
  (princ "\nAutomation complete.")
  (princ "\nType 'SETUP' or 'MAIN' at any time to rerun.")
  (princ "\n==================================================")

  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:SETUP & C:MAIN
;; Description: Registers this project's own command keywords within the BricsCAD session — named
;; from the project name (see projectCommandSlug in lispGenerator.ts) so this file's commands never
;; collide with another project's .lsp loaded into the same session.
;; ==========================================================================
(defun c:SETUP ()
  (Main)
  (princ)
)

(defun c:MAIN ()
  (Main)
  (princ)
)

(defun c:RL ()
  (load "C:/Users/IL010599/OneDrive - Illumine Industries Private Limited/00/PROJECTS/AutoLISP/bricscad-autolisp-workspace-main/bricscad-autolisp-workspace-main/generate_sheets.lsp")
  (princ "\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\n[SUCCESS] CKE_BRAIN project LISP loaded successfully.")
(princ "\nType 'SETUP' or 'MAIN' to execute drawing automation.")
(princ)
