# -*- coding: utf-8 -*-
"""
BricsCAD Desktop COM Automation Helper Script
File: bricscad_automation.py
Usage: python bricscad_automation.py --dwg "path/to/save.dwg" --lisp "path/to/generate_sheets.lsp"
"""

import os
import sys
import time
import argparse
import win32com.client

def parse_args():
    parser = argparse.ArgumentParser(description="Automate BricsCAD drawing creation via COM.")
    parser.add_argument("--dwg", required=True, help="Full path of the new DWG file to create/save.")
    parser.add_argument("--lisp", required=True, help="Full path of the generate_sheets.lsp script to load.")
    return parser.parse_args()

def connect_to_bricscad():
    print("[INFO] Connecting to BricsCAD via COM...")
    try:
        app = win32com.client.GetActiveObject("BricscadApp.AcadApplication")
        print("[SUCCESS] Attached to running BricsCAD instance.")
    except Exception:
        print("[INFO] BricsCAD is not running. Launching new instance...")
        try:
            app = win32com.client.Dispatch("BricscadApp.AcadApplication")
            app.Visible = True
            print("[SUCCESS] Launched BricsCAD successfully.")
        except Exception as e:
            print(f"[ERROR] Failed to start BricsCAD: {e}")
            sys.exit(1)
    return app

def run_automation():
    args = parse_args()
    
    # Connect
    app = connect_to_bricscad()
    
    # Create new document
    print("[INFO] Creating a fresh new drawing document...")
    try:
        doc = app.Documents.Add()
        print(f"[SUCCESS] New drawing created: {doc.Name}")
    except Exception as e:
        print(f"[ERROR] Failed to add new document: {e}")
        # Try to hook into active document as fallback
        try:
            doc = app.ActiveDocument
            print(f"[INFO] Using active document instead: {doc.Name}")
        except Exception:
            sys.exit(1)
            
    # Load and run the AutoLISP script
    lisp_path = os.path.abspath(args.lisp).replace("\\", "/")
    print(f"[INFO] Loading AutoLISP script: {lisp_path}")
    
    # Load the LISP script
    load_cmd = f'(load "{lisp_path}")\n'
    doc.SendCommand(load_cmd)
    time.sleep(1.5)  # Wait for load
    
    # Run the MAIN command
    print("[INFO] Running Main layout automation command...")
    doc.SendCommand("MAIN\n")
    
    # Wait for the LISP command to complete its execution
    time.sleep(4.0)
    
    # Save the drawing
    output_dwg = os.path.abspath(args.dwg)
    print(f"[INFO] Saving drawing to: {output_dwg}")
    try:
        # Create directories if they do not exist
        output_dir = os.path.dirname(output_dwg)
        if output_dir and not os.path.exists(output_dir):
            os.makedirs(output_dir, exist_ok=True)
            
        doc.SaveAs(output_dwg)
        print(f"[SUCCESS] Drawing saved successfully: {output_dwg}")
    except Exception as e:
        print(f"[ERROR] Failed to save drawing: {e}")
        # Try backup save command
        doc.SendCommand(f'_.saveas  "{output_dwg}"\n')
        time.sleep(2)
        
    print("[SUCCESS] BricsCAD automation completed successfully.")

if __name__ == "__main__":
    run_automation()
