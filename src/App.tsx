/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import { Upload, FileText, Loader2, AlertCircle, FileUp, Table as TableIcon, Download, Printer } from 'lucide-react';
import { GoogleGenAI, Type } from '@google/genai';
import * as XLSX from 'xlsx';
import domtoimage from 'dom-to-image-more';
import jsPDF from 'jspdf';

const apiKey = import.meta.env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
const ai = new GoogleGenAI({ apiKey: apiKey as string });

interface OTRecord {
  name: string;
  date: string;
  hours: number;
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [records, setRecords] = useState<OTRecord[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selectedFile = e.target.files[0];
      if (selectedFile.type !== 'application/pdf') {
        setError('กรุณาอัปโหลดไฟล์ PDF เท่านั้น');
        setFile(null);
        return;
      }
      setFile(selectedFile);
      setError(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      if (droppedFile.type !== 'application/pdf') {
        setError('กรุณาอัปโหลดไฟล์ PDF เท่านั้น');
        setFile(null);
        return;
      }
      setFile(droppedFile);
      setError(null);
    }
  };

  const processPDF = async () => {
    if (!file) return;

    setLoading(true);
    setError(null);

    try {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = async () => {
        const base64Data = (reader.result as string).split(',')[1];

        const prompt = `
          Extract overtime data from the provided PDF document.
          The document contains a table with employee names (look for 'ชื่อ สกุล' or similar) and their overtime hours (look for 'จำนวน ชม. รวมของการปฏิบัติงาน' or similar).
          There should also be a date associated with these records. If the date is in the document header, apply it to all records. If it's in the table, use the specific date for each row.
          
          CRITICAL INSTRUCTION FOR HOURS:
          Extract the hours EXACTLY as they appear in the document. Do NOT convert them to decimal base 10.
          For example, if the document says "1.30", return the number 1.30. If it says "1.05", return 1.05. If it says "2.45", return 2.45.
          The format is HH.MM where HH is hours and MM is minutes.
          
          Return a JSON array of objects. Each object must have:
          - 'name': The employee's full name (string).
          - 'date': The date of the overtime in 'YYYY-MM-DD' format (string).
          - 'hours': The exact overtime hours as a number in HH.MM format (number).
        `;

        try {
          const response = await ai.models.generateContent({
            model: 'gemini-3.1-pro-preview',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: 'application/pdf',
                      data: base64Data,
                    },
                  },
                  { text: prompt },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    date: { type: Type.STRING },
                    hours: { type: Type.NUMBER },
                  },
                  required: ['name', 'date', 'hours'],
                },
              },
            },
          });

          if (response.text) {
            const parsedRecords = JSON.parse(response.text) as OTRecord[];
            if (parsedRecords.length === 0) {
              setError("ไม่พบข้อมูล OT ในไฟล์ PDF นี้");
            } else {
              setRecords(parsedRecords);
            }
          } else {
            setError("ไม่สามารถดึงข้อมูลจาก PDF ได้");
          }
        } catch (err: any) {
          console.error(err);
          setError(err.message || "เกิดข้อผิดพลาดในการประมวลผล PDF จาก AI");
        } finally {
          setLoading(false);
        }
      };
      reader.onerror = () => {
        setError("เกิดข้อผิดพลาดในการอ่านไฟล์");
        setLoading(false);
      };
    } catch (err: any) {
      setError(err.message || "เกิดข้อผิดพลาดที่ไม่คาดคิด");
      setLoading(false);
    }
  };

  // Process data for cross-tabulation
  const dates = Array.from<string>(new Set(records.map((r) => r.date))).sort();
  const names = Array.from<string>(new Set(records.map((r) => r.name))).sort();

  const timeToMinutes = (time: number) => {
    const hours = Math.floor(time);
    const minutes = Math.round((time - hours) * 100);
    return hours * 60 + minutes;
  };

  const minutesToTime = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours + mins / 100;
  };

  const dataMatrix = names.map((name) => {
    const row: Record<string, any> = { name };
    let totalMinutes = 0;
    dates.forEach((date) => {
      const matchingRecords = records.filter((r) => r.name === name && r.date === date);
      const dayMinutes = matchingRecords.reduce((sum, r) => sum + timeToMinutes(r.hours), 0);
      row[date] = minutesToTime(dayMinutes);
      totalMinutes += dayMinutes;
    });
    row.total = minutesToTime(totalMinutes);
    return row;
  });

  const colTotals: Record<string, number> = {};
  let grandTotalMinutes = 0;
  dates.forEach((date) => {
    const colMinutes = dataMatrix.reduce((sum, row) => sum + timeToMinutes(row[date] || 0), 0);
    colTotals[date] = minutesToTime(colMinutes);
    grandTotalMinutes += colMinutes;
  });
  colTotals.total = minutesToTime(grandTotalMinutes);

  const formatDate = (dateString: string) => {
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return dateString;
      return new Intl.DateTimeFormat('th-TH', { day: '2-digit', month: 'short', year: '2-digit' }).format(date);
    } catch (e) {
      return dateString;
    }
  };

  const downloadExcel = () => {
    const wsData: any[][] = [];
    
    // Header row
    const headerRow = ['ชื่อ-สกุล', ...dates.map(formatDate), 'รวม (ชม.)'];
    wsData.push(headerRow);
    
    // Data rows
    dataMatrix.forEach(row => {
      const rowData: any[] = [row.name];
      dates.forEach(date => {
        rowData.push(row[date] > 0 ? row[date].toFixed(2) : '-');
      });
      rowData.push(row.total.toFixed(2));
      wsData.push(rowData);
    });
    
    // Footer row
    const footerRow: any[] = ['รวมทั้งหมด'];
    dates.forEach(date => {
      footerRow.push(colTotals[date] > 0 ? colTotals[date].toFixed(2) : '-');
    });
    footerRow.push(colTotals.total.toFixed(2));
    wsData.push(footerRow);
    
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'OT Summary');
    
    XLSX.writeFile(wb, 'OT_Summary.xlsx');
  };

  const handlePrint = async () => {
    const element = document.getElementById('print-content');
    if (!element) return;
    
    setIsGeneratingPDF(true);
    try {
      // Temporarily hide buttons and show full table
      const buttonsContainer = element.querySelector('.no-print') as HTMLElement;
      const originalDisplay = buttonsContainer ? buttonsContainer.style.display : '';
      if (buttonsContainer) buttonsContainer.style.display = 'none';
      
      const tableContainer = element.querySelector('.overflow-x-auto') as HTMLElement;
      const originalOverflow = tableContainer ? tableContainer.style.overflow : '';
      if (tableContainer) tableContainer.style.overflow = 'visible';
      
      const imgData = await domtoimage.toPng(element, {
        bgcolor: '#ffffff',
        width: element.scrollWidth,
        height: element.scrollHeight,
        style: {
          transform: 'scale(1)',
          transformOrigin: 'top left'
        }
      });
      
      // Restore styles
      if (buttonsContainer) buttonsContainer.style.display = originalDisplay;
      if (tableContainer) tableContainer.style.overflow = originalOverflow;
      
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4'
      });
      
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (element.scrollHeight * pdfWidth) / element.scrollWidth;
      
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
      pdf.save('OT_Summary.pdf');
    } catch (error) {
      console.error('Error generating PDF:', error);
      setError('เกิดข้อผิดพลาดในการสร้างไฟล์ PDF กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans selection:bg-indigo-100 selection:text-indigo-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        {/* Header */}
        <div className="text-center space-y-4 no-print">
          <div className="inline-flex items-center justify-center p-3 bg-indigo-100 rounded-2xl mb-4">
            <TableIcon className="w-8 h-8 text-indigo-600" />
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-gray-900 sm:text-5xl">
            ระบบสรุปชั่วโมงล่วงเวลา (OT)
          </h1>
          <p className="text-lg text-gray-500 max-w-2xl mx-auto">
            อัปโหลดไฟล์ PDF เพื่อแปลงข้อมูลรายการเป็นตารางสรุปแบบ Cross-tabulation โดยอัตโนมัติ
          </p>
        </div>

        {/* Upload Section */}
        <div className="max-w-3xl mx-auto no-print">
          <div
            className={`relative group rounded-3xl border-2 border-dashed p-12 text-center transition-all duration-200 ease-in-out ${
              file ? 'border-indigo-300 bg-indigo-50/50' : 'border-gray-300 hover:border-indigo-400 hover:bg-gray-50'
            }`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept="application/pdf"
              className="hidden"
            />
            
            <div className="space-y-6">
              {file ? (
                <div className="flex flex-col items-center space-y-4">
                  <div className="p-4 bg-white rounded-full shadow-sm">
                    <FileText className="w-10 h-10 text-indigo-500" />
                  </div>
                  <div>
                    <p className="text-lg font-medium text-gray-900">{file.name}</p>
                    <p className="text-sm text-gray-500">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                  </div>
                  <div className="flex space-x-4 pt-2">
                    <button
                      onClick={() => setFile(null)}
                      className="px-4 py-2 text-sm font-medium text-gray-600 bg-white border border-gray-300 rounded-full hover:bg-gray-50 transition-colors"
                      disabled={loading}
                    >
                      เปลี่ยนไฟล์
                    </button>
                    <button
                      onClick={processPDF}
                      disabled={loading}
                      className="inline-flex items-center px-6 py-2 text-sm font-medium text-white bg-indigo-600 rounded-full hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          กำลังประมวลผล...
                        </>
                      ) : (
                        <>
                          <FileUp className="w-4 h-4 mr-2" />
                          สร้างตารางสรุป
                        </>
                      )}
                    </button>
                  </div>
                  {loading && (
                    <p className="text-sm text-indigo-600 mt-4 animate-pulse">
                      กำลังใช้ AI อ่านข้อมูลจาก PDF... หากไฟล์มีขนาดใหญ่หรือมีหลายหน้า อาจใช้เวลา 1-2 นาที โปรดรอสักครู่
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center space-y-4">
                  <div className="p-4 bg-white rounded-full shadow-sm group-hover:scale-105 transition-transform">
                    <Upload className="w-10 h-10 text-gray-400 group-hover:text-indigo-500 transition-colors" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-lg font-medium text-gray-900">
                      ลากไฟล์ PDF มาวางที่นี่
                    </p>
                    <p className="text-sm text-gray-500">
                      หรือคลิกเพื่อเลือกไฟล์จากเครื่องของคุณ
                    </p>
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 px-6 py-2.5 text-sm font-medium text-indigo-600 bg-indigo-50 rounded-full hover:bg-indigo-100 transition-colors"
                  >
                    เลือกไฟล์ PDF
                  </button>
                </div>
              )}
            </div>
          </div>

          {error && (
            <div className="mt-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start space-x-3">
              <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-red-700 whitespace-pre-wrap leading-relaxed">{error}</p>
            </div>
          )}
        </div>

        {/* Table Section */}
        {records.length > 0 && (
          <div id="print-content" className="space-y-6 transition-all duration-500 bg-white p-6 rounded-3xl shadow-sm border border-gray-200">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center space-x-4">
                <h2 className="text-2xl font-bold text-gray-900">ตารางสรุปชั่วโมง OT</h2>
                <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-indigo-50 text-indigo-700">
                  พบข้อมูล {names.length} คน
                </span>
              </div>
              
              <div className="flex items-center space-x-3 no-print">
                <button
                  onClick={downloadExcel}
                  className="inline-flex items-center px-4 py-2 text-sm font-medium text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors border border-emerald-200"
                >
                  <Download className="w-4 h-4 mr-2" />
                  ดาวน์โหลด Excel
                </button>
                <button
                  onClick={handlePrint}
                  disabled={isGeneratingPDF}
                  className="inline-flex items-center px-4 py-2 text-sm font-medium text-gray-700 bg-white rounded-lg hover:bg-gray-50 transition-colors border border-gray-300 shadow-sm disabled:opacity-50"
                >
                  {isGeneratingPDF ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Printer className="w-4 h-4 mr-2" />
                  )}
                  {isGeneratingPDF ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลด PDF'}
                </button>
              </div>
            </div>

            <div className="overflow-hidden print-table-container">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left whitespace-nowrap">
                  <thead className="text-xs text-gray-600 uppercase bg-gray-50/80 border-b border-gray-200">
                    <tr>
                      <th className="sticky left-0 z-20 bg-gray-50/95 backdrop-blur-sm px-6 py-4 font-semibold border-r border-gray-200 shadow-[1px_0_0_0_#e5e7eb]">
                        ชื่อ-สกุล
                      </th>
                      {dates.map((date) => (
                        <th key={date} className="px-6 py-4 font-semibold text-center min-w-[100px]">
                          {formatDate(date)}
                        </th>
                      ))}
                      <th className="sticky right-0 z-20 bg-gray-50/95 backdrop-blur-sm px-6 py-4 font-semibold text-center border-l border-gray-200 shadow-[-1px_0_0_0_#e5e7eb]">
                        รวม (ชม.)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {dataMatrix.map((row) => (
                      <tr key={row.name} className="group hover:bg-gray-50/80 transition-colors">
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-gray-50/80 px-6 py-4 font-medium text-gray-900 border-r border-gray-100 shadow-[1px_0_0_0_#f3f4f6] transition-colors">
                          {row.name}
                        </td>
                        {dates.map((date) => (
                          <td key={date} className="px-6 py-4 text-center text-gray-600">
                            {row[date] > 0 ? (
                              <span className="inline-flex items-center justify-center px-2 py-1 rounded bg-indigo-50 text-indigo-700 font-medium min-w-[3rem]">
                                {row[date].toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-gray-300">-</span>
                            )}
                          </td>
                        ))}
                        <td className="sticky right-0 z-10 bg-white group-hover:bg-gray-50/80 px-6 py-4 font-bold text-center text-indigo-600 border-l border-gray-100 shadow-[-1px_0_0_0_#f3f4f6] transition-colors">
                          {row.total.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-indigo-50/80 font-bold border-t-2 border-indigo-100">
                      <td className="sticky left-0 z-20 bg-indigo-50/95 backdrop-blur-sm px-6 py-5 border-r border-indigo-100 shadow-[1px_0_0_0_#e0e7ff] text-indigo-900">
                        รวมทั้งหมด
                      </td>
                      {dates.map((date) => (
                        <td key={date} className="px-6 py-5 text-center text-indigo-700">
                          {colTotals[date] > 0 ? colTotals[date].toFixed(2) : '-'}
                        </td>
                      ))}
                      <td className="sticky right-0 z-20 bg-indigo-50/95 backdrop-blur-sm px-6 py-5 text-center text-indigo-700 border-l border-indigo-100 shadow-[-1px_0_0_0_#e0e7ff] text-lg">
                        {colTotals.total.toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
