import {
  AlarmClock, ArrowLeftRight, Banknote, BellRing, BookOpen, Box, Bug, Calculator, CalendarDays, Car, ChartLine, CircleCheck, ClipboardCheck, Clock, Coins, Eye, Factory, FileText, Flag, Flame,
  Gift, Globe, Hand, HandCoins, Handshake, Home, Image as ImageIcon, Inbox, Landmark, ListTodo, Lock, Mail, MapPin, Megaphone, MessageCircle, Pause, Phone, PlusCircle, QrCode, ReceiptText,
  Repeat, Rocket, Search, Send, Settings, ShieldCheck, ShoppingCart, Split, SquarePen, Star, Tag, Target, TicketPercent, ToggleRight, Trophy, Truck, Undo2, Upload, User, Users, Video, Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { WorkflowIcon } from '@/lib/workflows/types';

export const WORKFLOW_ICONS: Record<WorkflowIcon, LucideIcon> = {
  approve: ClipboardCheck, bank: Landmark, bell: BellRing, book: BookOpen, box: Box, bug: Bug, calculator: Calculator, calendar: CalendarDays, car: Car, cart: ShoppingCart, chart: ChartLine,
  chat: MessageCircle, check: CircleCheck, clock: Clock, coins: Coins, coupon: TicketPercent, decide: Split, edit: SquarePen, eye: Eye, factory: Factory, file: FileText, flame: Flame, flag: Flag,
  gift: Gift, globe: Globe, hand: Hand, handshake: Handshake, home: Home, image: ImageIcon, inbox: Inbox, lock: Lock, list: ListTodo, mail: Mail, map: MapPin, megaphone: Megaphone,
  money: Banknote, move: ArrowLeftRight, pause: Pause, phone: Phone, plus: PlusCircle, qr: QrCode, receipt: ReceiptText, refund: HandCoins, repeat: Repeat, return: Undo2, rocket: Rocket,
  search: Search, send: Send, settings: Settings, shield: ShieldCheck, star: Star, switch: ToggleRight, tag: Tag, target: Target, trophy: Trophy, truck: Truck, upload: Upload, user: User,
  users: Users, video: Video, wallet: Wallet, warn: AlarmClock,
};
