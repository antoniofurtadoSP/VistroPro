/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, createContext, useContext, useRef } from 'react';
import { 
  GoogleAuthProvider, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged,
  User as FirebaseUser 
} from 'firebase/auth';
import { 
  collection, 
  doc, 
  setDoc, 
  getDoc, 
  onSnapshot, 
  query, 
  where, 
  orderBy,
  limit,
  addDoc,
  updateDoc,
  deleteDoc,
  Timestamp
} from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { auth, db, storage } from './firebase';
import { User, Property, Inspection, InspectionItem, UserRole, PropertyType, InspectionType, ItemCondition } from './types';
import { 
  Home, 
  ClipboardList, 
  Plus, 
  LogOut, 
  User as UserIcon, 
  Search, 
  MapPin, 
  Calendar, 
  CheckCircle2, 
  AlertCircle,
  Camera,
  FileText,
  ChevronRight,
  ArrowLeft,
  Trash2,
  Sparkles,
  X,
  Upload,
  Save,
  Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { format } from 'date-fns';
import { GoogleGenAI } from "@google/genai";
import SignatureCanvas from 'react-signature-canvas';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

// --- Utilities ---
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

// --- Context ---
interface AuthContextType {
  user: User | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};

// --- Components ---

const Modal = ({ isOpen, onClose, title, children }: { isOpen: boolean, onClose: () => void, title: string, children: React.ReactNode }) => (
  <AnimatePresence>
    {isOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-zinc-900/60 backdrop-blur-sm"
        />
        <motion.div 
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden"
        >
          <div className="p-6 border-b border-zinc-100 flex items-center justify-between">
            <h3 className="text-xl font-bold">{title}</h3>
            <button onClick={onClose} className="p-2 hover:bg-zinc-100 rounded-full transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-6 max-h-[80vh] overflow-y-auto">
            {children}
          </div>
        </motion.div>
      </div>
    )}
  </AnimatePresence>
);

const ErrorBoundary = ({ children }: { children: React.ReactNode }) => {
  const [hasError, setHasError] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      if (event.error?.message?.startsWith('{')) {
        try {
          const info = JSON.parse(event.error.message);
          setErrorMsg(`Database Error: ${info.error} at ${info.path}`);
          setHasError(true);
        } catch {
          // Fallback
        }
      }
    };
    window.addEventListener('error', handleError);
    return () => window.removeEventListener('error', handleError);
  }, []);

  if (hasError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 p-4">
        <div className="bg-white p-8 rounded-2xl shadow-sm border border-zinc-200 max-w-md w-full text-center">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
          <p className="text-zinc-500 mb-6">{errorMsg || "An unexpected error occurred."}</p>
          <button 
            onClick={() => window.location.reload()}
            className="w-full py-3 bg-zinc-900 text-white rounded-xl font-medium hover:bg-zinc-800 transition-colors"
          >
            Reload Application
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    return onAuthStateChanged(auth, async (fUser) => {
      setFirebaseUser(fUser);
      if (fUser) {
        const userDoc = await getDoc(doc(db, 'users', fUser.uid));
        if (userDoc.exists()) {
          setUser(userDoc.data() as User);
        } else {
          const newUser: User = {
            uid: fUser.uid,
            email: fUser.email || '',
            displayName: fUser.displayName || 'User',
            photoURL: fUser.photoURL || '',
            role: 'inspector',
            createdAt: new Date().toISOString(),
          };
          await setDoc(doc(db, 'users', fUser.uid), newUser);
          setUser(newUser);
        }
      } else {
        setUser(null);
      }
      setLoading(false);
    });
  }, []);

  const login = async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  };

  const logout = async () => {
    await signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, firebaseUser, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

const Sidebar = ({ activeTab, setActiveTab }: { activeTab: string, setActiveTab: (t: string) => void }) => {
  const { logout, user } = useAuth();

  const menuItems = [
    { id: 'dashboard', label: 'Dashboard', icon: Home },
    { id: 'properties', label: 'Properties', icon: MapPin },
    { id: 'inspections', label: 'Inspections', icon: ClipboardList },
  ];

  return (
    <div className="w-64 bg-white border-r border-zinc-200 flex flex-col h-screen sticky top-0">
      <div className="p-6">
        <div className="flex items-center gap-2 mb-8">
          <div className="w-8 h-8 bg-zinc-900 rounded-lg flex items-center justify-center">
            <ClipboardList className="w-5 h-5 text-white" />
          </div>
          <span className="text-xl font-bold tracking-tight text-zinc-900">VistoPro</span>
        </div>

        <nav className="space-y-1">
          {menuItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all",
                activeTab === item.id 
                  ? "bg-zinc-900 text-white shadow-md" 
                  : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
              )}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="mt-auto p-6 border-t border-zinc-100">
        <div className="flex items-center gap-3 mb-6">
          <img src={user?.photoURL || "https://picsum.photos/seed/user/100"} alt="" className="w-10 h-10 rounded-full border border-zinc-200" />
          <div className="overflow-hidden">
            <p className="text-sm font-semibold truncate">{user?.displayName}</p>
            <p className="text-xs text-zinc-500 truncate capitalize">{user?.role}</p>
          </div>
        </div>
        <button 
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-zinc-600 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
};

const PropertyCard = ({ property, onClick }: { property: Property, onClick: () => void, key?: React.Key }) => (
  <motion.div 
    layout
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    onClick={onClick}
    className="group bg-white rounded-2xl border border-zinc-200 overflow-hidden hover:shadow-xl hover:shadow-zinc-200/50 transition-all cursor-pointer"
  >
    <div className="aspect-video relative overflow-hidden">
      <img 
        src={property.imageUrl || `https://picsum.photos/seed/${property.id}/800/450`} 
        alt="" 
        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        referrerPolicy="no-referrer"
      />
      <div className="absolute top-3 right-3">
        <span className="px-3 py-1 bg-white/90 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider rounded-full shadow-sm">
          {property.type}
        </span>
      </div>
    </div>
    <div className="p-5">
      <h3 className="font-semibold text-zinc-900 mb-1 truncate">{property.address}</h3>
      <div className="flex items-center gap-1.5 text-zinc-500 text-sm">
        <MapPin className="w-3.5 h-3.5" />
        <span>{property.city}</span>
      </div>
      <div className="mt-4 pt-4 border-t border-zinc-50 flex items-center justify-between">
        <span className="text-xs text-zinc-400">Owner: {property.ownerName}</span>
        <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-900 transition-colors" />
      </div>
    </div>
  </motion.div>
);

const InspectionRow = ({ inspection, property, onClick }: { inspection: Inspection, property?: Property, onClick: () => void, key?: React.Key }) => (
  <div 
    onClick={onClick}
    className="flex items-center gap-4 p-4 hover:bg-zinc-50 transition-colors cursor-pointer group"
  >
    <div className={cn(
      "w-10 h-10 rounded-xl flex items-center justify-center",
      inspection.status === 'completed' ? "bg-emerald-50 text-emerald-600" : 
      inspection.status === 'in_progress' ? "bg-amber-50 text-amber-600" : "bg-zinc-100 text-zinc-400"
    )}>
      {inspection.status === 'completed' ? <CheckCircle2 className="w-5 h-5" /> : <ClipboardList className="w-5 h-5" />}
    </div>
    <div className="flex-1 min-w-0">
      <p className="text-sm font-semibold text-zinc-900 truncate">
        {property?.address || "Loading property..."}
      </p>
      <div className="flex items-center gap-3 mt-0.5">
        <span className="text-xs text-zinc-500 capitalize">{inspection.type} Inspection</span>
        <span className="w-1 h-1 rounded-full bg-zinc-300" />
        <span className="text-xs text-zinc-500">{format(new Date(inspection.date), 'MMM d, yyyy')}</span>
      </div>
    </div>
    <div className="text-right">
      <span className={cn(
        "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full",
        inspection.status === 'completed' ? "bg-emerald-100 text-emerald-700" : 
        inspection.status === 'in_progress' ? "bg-amber-100 text-amber-700" : "bg-zinc-200 text-zinc-700"
      )}>
        {inspection.status.replace('_', ' ')}
      </span>
    </div>
    <ChevronRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-900 transition-colors" />
  </div>
);

// --- Main Views ---

const DashboardView = ({ onSelectProperty, onSelectInspection, onAddProperty, onAddInspection }: { 
  onSelectProperty: (p: Property) => void, 
  onSelectInspection: (i: Inspection) => void,
  onAddProperty: () => void,
  onAddInspection: () => void
}) => {
  const [properties, setProperties] = useState<Property[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    
    const pQuery = query(collection(db, 'properties'), orderBy('createdAt', 'desc'), limit(4));
    const unsubP = onSnapshot(pQuery, (snap) => {
      setProperties(snap.docs.map(d => ({ id: d.id, ...d.data() } as Property)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'properties'));

    const iQuery = query(collection(db, 'inspections'), orderBy('date', 'desc'), limit(5));
    const unsubI = onSnapshot(iQuery, (snap) => {
      setInspections(snap.docs.map(d => ({ id: d.id, ...d.data() } as Inspection)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'inspections'));

    return () => { unsubP(); unsubI(); };
  }, [user]);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-zinc-900">Welcome back, {user?.displayName?.split(' ')[0]}</h1>
        <p className="text-zinc-500 mt-1">Here's what's happening with your properties today.</p>
      </header>

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Recent Properties</h2>
          <button className="text-sm font-medium text-zinc-500 hover:text-zinc-900 transition-colors">View All</button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {properties.map(p => (
            <PropertyCard key={p.id} property={p} onClick={() => onSelectProperty(p)} />
          ))}
          {properties.length === 0 && (
            <div className="col-span-full py-12 text-center bg-zinc-50 rounded-2xl border-2 border-dashed border-zinc-200">
              <MapPin className="w-8 h-8 text-zinc-300 mx-auto mb-2" />
              <p className="text-zinc-400">No properties found. Add your first one!</p>
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <section className="lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold">Recent Inspections</h2>
            <button className="text-sm font-medium text-zinc-500 hover:text-zinc-900 transition-colors">View All</button>
          </div>
          <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden divide-y divide-zinc-100">
            {inspections.map(i => (
              <InspectionRow key={i.id} inspection={i} onClick={() => onSelectInspection(i)} />
            ))}
            {inspections.length === 0 && (
              <div className="p-12 text-center text-zinc-400">
                No inspections recorded yet.
              </div>
            )}
          </div>
        </section>

        <section>
          <h2 className="text-lg font-semibold mb-4">Quick Actions</h2>
          <div className="space-y-3">
            <button 
              onClick={onAddInspection}
              className="w-full flex items-center gap-3 p-4 bg-zinc-900 text-white rounded-2xl hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-900/10"
            >
              <Plus className="w-5 h-5" />
              <span className="font-medium">New Inspection</span>
            </button>
            <button 
              onClick={onAddProperty}
              className="w-full flex items-center gap-3 p-4 bg-white border border-zinc-200 text-zinc-900 rounded-2xl hover:bg-zinc-50 transition-all"
            >
              <MapPin className="w-5 h-5 text-zinc-400" />
              <span className="font-medium">Add Property</span>
            </button>
            <button className="w-full flex items-center gap-3 p-4 bg-white border border-zinc-200 text-zinc-900 rounded-2xl hover:bg-zinc-50 transition-all">
              <Sparkles className="w-5 h-5 text-zinc-400" />
              <span className="font-medium">AI Report Analysis</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

const PropertyDetailView = ({ property, onBack, onNewInspection }: { property: Property, onBack: () => void, onNewInspection: () => void }) => {
  const [inspections, setInspections] = useState<Inspection[]>([]);

  useEffect(() => {
    const q = query(collection(db, 'inspections'), where('propertyId', '==', property.id), orderBy('date', 'desc'));
    return onSnapshot(q, (snap) => {
      setInspections(snap.docs.map(d => ({ id: d.id, ...d.data() } as Inspection)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, `inspections for ${property.id}`));
  }, [property.id]);

  return (
    <div className="space-y-8">
      <button onClick={onBack} className="flex items-center gap-2 text-zinc-500 hover:text-zinc-900 transition-colors">
        <ArrowLeft className="w-4 h-4" />
        Back to Dashboard
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-8">
          <div className="bg-white rounded-3xl border border-zinc-200 overflow-hidden">
            <img src={property.imageUrl || `https://picsum.photos/seed/${property.id}/1200/600`} alt="" className="w-full h-64 object-cover" />
            <div className="p-8">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="text-3xl font-bold text-zinc-900">{property.address}</h1>
                  <p className="text-zinc-500 flex items-center gap-1.5 mt-1">
                    <MapPin className="w-4 h-4" />
                    {property.city}
                  </p>
                </div>
                <span className="px-4 py-1.5 bg-zinc-100 text-zinc-700 text-xs font-bold uppercase tracking-widest rounded-full">
                  {property.type}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-8 mt-8 pt-8 border-t border-zinc-100">
                <div>
                  <p className="text-xs text-zinc-400 uppercase font-bold tracking-wider mb-1">Owner Name</p>
                  <p className="font-medium">{property.ownerName}</p>
                </div>
                <div>
                  <p className="text-xs text-zinc-400 uppercase font-bold tracking-wider mb-1">Added On</p>
                  <p className="font-medium">{format(new Date(property.createdAt), 'MMMM d, yyyy')}</p>
                </div>
              </div>
            </div>
          </div>

          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">Inspection History</h2>
              <button 
                onClick={onNewInspection}
                className="flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white rounded-xl text-sm font-medium hover:bg-zinc-800 transition-all"
              >
                <Plus className="w-4 h-4" />
                New Inspection
              </button>
            </div>
            <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden divide-y divide-zinc-100">
              {inspections.map(i => (
                <InspectionRow key={i.id} inspection={i} onClick={() => {}} />
              ))}
              {inspections.length === 0 && (
                <div className="p-12 text-center text-zinc-400">
                  No inspections recorded for this property.
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="space-y-6">
          <div className="bg-zinc-900 rounded-3xl p-6 text-white">
            <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              AI Insights
            </h3>
            <p className="text-zinc-400 text-sm leading-relaxed mb-6">
              Based on the last 3 inspections, this property shows consistent maintenance. No major issues detected in the structural areas.
            </p>
            <button className="w-full py-3 bg-white/10 hover:bg-white/20 rounded-xl text-sm font-medium transition-all">
              Generate Full AI Summary
            </button>
          </div>

          <div className="bg-white rounded-3xl border border-zinc-200 p-6">
            <h3 className="font-bold mb-4">Documents</h3>
            <div className="space-y-3">
              {[1, 2].map(n => (
                <div key={n} className="flex items-center gap-3 p-3 rounded-xl border border-zinc-100 hover:bg-zinc-50 transition-colors cursor-pointer">
                  <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Contract_{n}.pdf</p>
                    <p className="text-[10px] text-zinc-400">2.4 MB • PDF</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const InspectionDetailView = ({ inspection, onBack, onAddItem }: { inspection: Inspection, onBack: () => void, onAddItem: () => void }) => {
  const [items, setItems] = useState<InspectionItem[]>([]);
  const [property, setProperty] = useState<Property | null>(null);
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fetchProperty = async () => {
      const docSnap = await getDoc(doc(db, 'properties', inspection.propertyId));
      if (docSnap.exists()) setProperty({ id: docSnap.id, ...docSnap.data() } as Property);
    };
    fetchProperty();

    const q = query(collection(db, 'inspections', inspection.id, 'items'));
    return onSnapshot(q, (snap) => {
      setItems(snap.docs.map(d => ({ id: d.id, ...d.data() } as InspectionItem)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, `items for ${inspection.id}`));
  }, [inspection.id, inspection.propertyId]);

  const analyzeWithAI = async () => {
    setIsAiAnalyzing(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });
      const model = ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Analyze these property inspection items and provide a professional summary of the property condition: ${JSON.stringify(items)}`,
        config: {
          systemInstruction: "You are a professional real estate inspector. Provide a concise, professional summary of the property condition based on the provided items. Highlight any critical issues.",
        }
      });
      const response = await model;
      setAiSummary(response.text || "Could not generate summary.");
    } catch (error) {
      console.error(error);
      setAiSummary("Error generating AI summary.");
    } finally {
      setIsAiAnalyzing(false);
    }
  };

  const exportPDF = async () => {
    if (!reportRef.current) return;
    const canvas = await html2canvas(reportRef.current);
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF('p', 'mm', 'a4');
    const imgProps = pdf.getImageProperties(imgData);
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = (imgProps.height * pdfWidth) / imgProps.width;
    pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
    pdf.save(`Inspection_${inspection.id}.pdf`);
  };

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="flex items-center gap-2 text-zinc-500 hover:text-zinc-900 transition-colors">
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <div className="flex gap-3">
          <button 
            onClick={exportPDF}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-zinc-200 rounded-xl text-sm font-medium hover:bg-zinc-50 transition-all"
          >
            <Download className="w-4 h-4" /> Export PDF
          </button>
          <button 
            onClick={analyzeWithAI}
            disabled={isAiAnalyzing}
            className="flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white rounded-xl text-sm font-medium hover:bg-zinc-800 transition-all disabled:opacity-50"
          >
            {isAiAnalyzing ? "Analyzing..." : <><Sparkles className="w-4 h-4" /> AI Summary</>}
          </button>
        </div>
      </div>

      <div ref={reportRef} className="space-y-8 p-4 bg-zinc-50 rounded-3xl">
        <header className="bg-white p-8 rounded-3xl border border-zinc-200">
          <div className="flex items-start justify-between mb-6">
            <div>
              <h1 className="text-2xl font-bold text-zinc-900">Inspection Report</h1>
              <p className="text-zinc-500 mt-1">{property?.address}</p>
            </div>
            <span className={cn(
              "px-4 py-1.5 text-xs font-bold uppercase tracking-widest rounded-full",
              inspection.status === 'completed' ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
            )}>
              {inspection.status.replace('_', ' ')}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 pt-6 border-t border-zinc-100">
            <div>
              <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider mb-1">Date</p>
              <p className="text-sm font-medium">{format(new Date(inspection.date), 'MMM d, yyyy')}</p>
            </div>
            <div>
              <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider mb-1">Type</p>
              <p className="text-sm font-medium capitalize">{inspection.type}</p>
            </div>
            <div>
              <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider mb-1">Inspector</p>
              <p className="text-sm font-medium">John Doe</p>
            </div>
            <div>
              <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider mb-1">Items</p>
              <p className="text-sm font-medium">{items.length} Checked</p>
            </div>
          </div>
        </header>

        {aiSummary && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-zinc-900 text-white p-8 rounded-3xl relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 p-4 opacity-10">
              <Sparkles className="w-24 h-24" />
            </div>
            <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              AI Professional Summary
            </h3>
            <p className="text-zinc-300 leading-relaxed italic">"{aiSummary}"</p>
          </motion.div>
        )}

        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">Inspection Items</h2>
            <button 
              onClick={onAddItem}
              className="flex items-center gap-2 px-4 py-2 bg-zinc-100 text-zinc-900 rounded-xl text-sm font-medium hover:bg-zinc-200 transition-all"
            >
              <Plus className="w-4 h-4" />
              Add Item
            </button>
          </div>
          <div className="space-y-4">
            {items.map(item => (
              <div key={item.id} className="bg-white p-6 rounded-2xl border border-zinc-200 flex flex-col md:flex-row gap-6">
                <div className="w-full md:w-48 h-32 bg-zinc-100 rounded-xl overflow-hidden flex-shrink-0">
                  {item.photos?.[0] ? (
                    <img src={item.photos[0]} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-300">
                      <Camera className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="flex-1">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <h4 className="font-bold text-zinc-900">{item.item}</h4>
                      <p className="text-xs text-zinc-500">{item.area}</p>
                    </div>
                    <span className={cn(
                      "px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-full",
                      item.condition === 'new' || item.condition === 'good' ? "bg-emerald-50 text-emerald-600" : 
                      item.condition === 'fair' ? "bg-amber-50 text-amber-600" : "bg-red-50 text-red-600"
                    )}>
                      {item.condition}
                    </span>
                  </div>
                  <p className="text-sm text-zinc-600 leading-relaxed">{item.notes || "No notes provided."}</p>
                </div>
              </div>
            ))}
            {items.length === 0 && (
              <div className="py-20 text-center bg-zinc-50 rounded-3xl border-2 border-dashed border-zinc-200">
                <ClipboardList className="w-12 h-12 text-zinc-300 mx-auto mb-4" />
                <p className="text-zinc-500">No items added to this inspection yet.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

// --- Modals ---

const AddPropertyModal = ({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    address: '',
    city: '',
    ownerName: '',
    type: 'house' as PropertyType,
    imageUrl: ''
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setLoading(true);
    try {
      await addDoc(collection(db, 'properties'), {
        ...formData,
        createdBy: user.uid,
        createdAt: new Date().toISOString()
      });
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'properties');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add New Property">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Address</label>
          <input 
            required
            value={formData.address}
            onChange={e => setFormData({ ...formData, address: e.target.value })}
            className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            placeholder="123 Main St"
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">City</label>
            <input 
              required
              value={formData.city}
              onChange={e => setFormData({ ...formData, city: e.target.value })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
              placeholder="São Paulo"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Type</label>
            <select 
              value={formData.type}
              onChange={e => setFormData({ ...formData, type: e.target.value as PropertyType })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            >
              <option value="house">House</option>
              <option value="apartment">Apartment</option>
              <option value="commercial">Commercial</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Owner Name</label>
          <input 
            required
            value={formData.ownerName}
            onChange={e => setFormData({ ...formData, ownerName: e.target.value })}
            className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            placeholder="John Doe"
          />
        </div>
        <button 
          disabled={loading}
          className="w-full py-4 bg-zinc-900 text-white rounded-2xl font-bold hover:bg-zinc-800 transition-all disabled:opacity-50"
        >
          {loading ? "Saving..." : "Create Property"}
        </button>
      </form>
    </Modal>
  );
};

const AddInspectionModal = ({ isOpen, onClose, propertyId }: { isOpen: boolean, onClose: () => void, propertyId?: string }) => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [properties, setProperties] = useState<Property[]>([]);
  const [formData, setFormData] = useState({
    propertyId: propertyId || '',
    type: 'entry' as InspectionType,
    date: new Date().toISOString().split('T')[0]
  });

  useEffect(() => {
    const q = query(collection(db, 'properties'), orderBy('address'));
    return onSnapshot(q, (snap) => {
      setProperties(snap.docs.map(d => ({ id: d.id, ...d.data() } as Property)));
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setLoading(true);
    try {
      await addDoc(collection(db, 'inspections'), {
        ...formData,
        inspectorId: user.uid,
        status: 'draft',
        summary: ''
      });
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'inspections');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New Inspection">
      <form onSubmit={handleSubmit} className="space-y-4">
        {!propertyId && (
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Select Property</label>
            <select 
              required
              value={formData.propertyId}
              onChange={e => setFormData({ ...formData, propertyId: e.target.value })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            >
              <option value="">Choose a property...</option>
              {properties.map(p => (
                <option key={p.id} value={p.id}>{p.address}</option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Type</label>
            <select 
              value={formData.type}
              onChange={e => setFormData({ ...formData, type: e.target.value as InspectionType })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            >
              <option value="entry">Entry</option>
              <option value="exit">Exit</option>
              <option value="routine">Routine</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Date</label>
            <input 
              type="date"
              required
              value={formData.date}
              onChange={e => setFormData({ ...formData, date: e.target.value })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
            />
          </div>
        </div>
        <button 
          disabled={loading}
          className="w-full py-4 bg-zinc-900 text-white rounded-2xl font-bold hover:bg-zinc-800 transition-all disabled:opacity-50"
        >
          {loading ? "Starting..." : "Start Inspection"}
        </button>
      </form>
    </Modal>
  );
};

const AddItemModal = ({ isOpen, onClose, inspectionId }: { isOpen: boolean, onClose: () => void, inspectionId: string }) => {
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [formData, setFormData] = useState({
    area: '',
    item: '',
    condition: 'good' as ItemCondition,
    notes: '',
    photos: [] as string[]
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const storageRef = ref(storage, `inspections/${inspectionId}/${Date.now()}_${file.name}`);
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      setFormData(prev => ({ ...prev, photos: [...prev.photos, url] }));
    } catch (err) {
      console.error(err);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await addDoc(collection(db, 'inspections', inspectionId, 'items'), {
        ...formData,
        inspectionId
      });
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'inspection items');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Inspection Item">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Area</label>
            <input 
              required
              value={formData.area}
              onChange={e => setFormData({ ...formData, area: e.target.value })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
              placeholder="Living Room"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Item</label>
            <input 
              required
              value={formData.item}
              onChange={e => setFormData({ ...formData, item: e.target.value })}
              className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none"
              placeholder="Walls"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Condition</label>
          <div className="grid grid-cols-5 gap-2">
            {(['new', 'good', 'fair', 'poor', 'damaged'] as ItemCondition[]).map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setFormData({ ...formData, condition: c })}
                className={cn(
                  "py-2 text-[10px] font-bold uppercase rounded-lg border transition-all",
                  formData.condition === c ? "bg-zinc-900 text-white border-zinc-900" : "bg-white text-zinc-500 border-zinc-200"
                )}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Notes</label>
          <textarea 
            value={formData.notes}
            onChange={e => setFormData({ ...formData, notes: e.target.value })}
            className="w-full p-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-zinc-900 outline-none h-24 resize-none"
            placeholder="Describe any damage or observations..."
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-400 uppercase mb-1">Photos</label>
          <div className="flex flex-wrap gap-2">
            {formData.photos.map((url, i) => (
              <div key={i} className="w-16 h-16 rounded-lg overflow-hidden border border-zinc-200">
                <img src={url} alt="" className="w-full h-full object-cover" />
              </div>
            ))}
            <label className="w-16 h-16 rounded-lg border-2 border-dashed border-zinc-200 flex items-center justify-center cursor-pointer hover:bg-zinc-50 transition-colors">
              <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              {uploading ? <div className="w-4 h-4 border-2 border-zinc-900 border-t-transparent rounded-full animate-spin" /> : <Camera className="w-6 h-6 text-zinc-300" />}
            </label>
          </div>
        </div>
        <button 
          disabled={loading || uploading}
          className="w-full py-4 bg-zinc-900 text-white rounded-2xl font-bold hover:bg-zinc-800 transition-all disabled:opacity-50"
        >
          {loading ? "Saving..." : "Add Item"}
        </button>
      </form>
    </Modal>
  );
};

// --- Main App ---

const LoginView = () => {
  const { login } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#E4E3E0] p-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-12">
          <div className="w-16 h-16 bg-zinc-900 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-xl shadow-zinc-900/20">
            <ClipboardList className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-zinc-900">VistoPro</h1>
          <p className="text-zinc-500 mt-2">Professional Real Estate Inspections</p>
        </div>
        
        <div className="bg-white p-8 rounded-3xl shadow-sm border border-zinc-200">
          <h2 className="text-xl font-semibold mb-6 text-center">Sign in to your account</h2>
          <button 
            onClick={login}
            className="w-full flex items-center justify-center gap-3 py-4 bg-white border border-zinc-200 rounded-2xl font-medium hover:bg-zinc-50 transition-all group"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="" />
            Continue with Google
          </button>
          <p className="mt-8 text-center text-xs text-zinc-400 leading-relaxed">
            By continuing, you agree to our Terms of Service and Privacy Policy.
          </p>
        </div>
      </div>
    </div>
  );
};

const AppContent = () => {
  const { user, loading } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [selectedInspection, setSelectedInspection] = useState<Inspection | null>(null);
  
  const [isAddPropertyOpen, setIsAddPropertyOpen] = useState(false);
  const [isAddInspectionOpen, setIsAddInspectionOpen] = useState(false);
  const [isAddItemOpen, setIsAddItemOpen] = useState(false);

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-50">
      <motion.div 
        animate={{ rotate: 360 }}
        transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
        className="w-8 h-8 border-4 border-zinc-900 border-t-transparent rounded-full"
      />
    </div>
  );

  if (!user) return <LoginView />;

  return (
    <div className="flex min-h-screen bg-zinc-50">
      <Sidebar activeTab={activeTab} setActiveTab={(t) => {
        setActiveTab(t);
        setSelectedProperty(null);
        setSelectedInspection(null);
      }} />
      
      <main className="flex-1 p-8 max-w-7xl mx-auto w-full">
        <AnimatePresence mode="wait">
          {selectedInspection ? (
            <motion.div
              key="inspection-detail"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
            >
              <InspectionDetailView 
                inspection={selectedInspection} 
                onBack={() => setSelectedInspection(null)} 
                onAddItem={() => setIsAddItemOpen(true)}
              />
            </motion.div>
          ) : selectedProperty ? (
            <motion.div
              key="property-detail"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
            >
              <PropertyDetailView 
                property={selectedProperty} 
                onBack={() => setSelectedProperty(null)}
                onNewInspection={() => setIsAddInspectionOpen(true)}
              />
            </motion.div>
          ) : (
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              {activeTab === 'dashboard' && (
                <DashboardView 
                  onSelectProperty={setSelectedProperty} 
                  onSelectInspection={setSelectedInspection}
                  onAddProperty={() => setIsAddPropertyOpen(true)}
                  onAddInspection={() => setIsAddInspectionOpen(true)}
                />
              )}
              {activeTab === 'properties' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <h1 className="text-3xl font-bold">All Properties</h1>
                    <button 
                      onClick={() => setIsAddPropertyOpen(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white rounded-xl font-medium hover:bg-zinc-800 transition-all"
                    >
                      <Plus className="w-4 h-4" /> Add Property
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    <PropertiesList onSelect={setSelectedProperty} />
                  </div>
                </div>
              )}
              {activeTab === 'inspections' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <h1 className="text-3xl font-bold">All Inspections</h1>
                    <button 
                      onClick={() => setIsAddInspectionOpen(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white rounded-xl font-medium hover:bg-zinc-800 transition-all"
                    >
                      <Plus className="w-4 h-4" /> New Inspection
                    </button>
                  </div>
                  <div className="bg-white rounded-3xl border border-zinc-200 overflow-hidden divide-y divide-zinc-100">
                    <InspectionsList onSelect={setSelectedInspection} />
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <AddPropertyModal isOpen={isAddPropertyOpen} onClose={() => setIsAddPropertyOpen(false)} />
      <AddInspectionModal isOpen={isAddInspectionOpen} onClose={() => setIsAddInspectionOpen(false)} propertyId={selectedProperty?.id} />
      {selectedInspection && (
        <AddItemModal isOpen={isAddItemOpen} onClose={() => setIsAddItemOpen(false)} inspectionId={selectedInspection.id} />
      )}
    </div>
  );
};

const PropertiesList = ({ onSelect }: { onSelect: (p: Property) => void }) => {
  const [properties, setProperties] = useState<Property[]>([]);
  useEffect(() => {
    const q = query(collection(db, 'properties'), orderBy('createdAt', 'desc'));
    return onSnapshot(q, (snap) => {
      setProperties(snap.docs.map(d => ({ id: d.id, ...d.data() } as Property)));
    });
  }, []);
  return (
    <>
      {properties.map(p => <PropertyCard key={p.id} property={p} onClick={() => onSelect(p)} />)}
    </>
  );
};

const InspectionsList = ({ onSelect }: { onSelect: (i: Inspection) => void }) => {
  const [inspections, setInspections] = useState<Inspection[]>([]);
  useEffect(() => {
    const q = query(collection(db, 'inspections'), orderBy('date', 'desc'));
    return onSnapshot(q, (snap) => {
      setInspections(snap.docs.map(d => ({ id: d.id, ...d.data() } as Inspection)));
    });
  }, []);
  return (
    <>
      {inspections.map(i => <InspectionRow key={i.id} inspection={i} onClick={() => onSelect(i)} />)}
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ErrorBoundary>
  );
}
