import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, X, Flame, Check, Trophy, Sparkles } from 'lucide-react';
import { ATHLETE_AVATARS, AthleteAvatar } from '../../data/avatars';

interface AvatarModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentAvatar: AthleteAvatar;
  onSelectAvatar: (avatar: AthleteAvatar) => void;
  defaultSport?: string;
}

export const AvatarModal: React.FC<AvatarModalProps> = ({
  isOpen,
  onClose,
  currentAvatar,
  onSelectAvatar,
  defaultSport = 'mma',
}) => {
  const [selectedSport, setSelectedSport] = useState<string>(defaultSport);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const sports = [
    { id: 'mma', name: 'MMA / UFC', icon: '🥋' },
    { id: 'football', name: 'Football', icon: '⚽' },
    { id: 'basketball', name: 'Basketball', icon: '🏀' },
    { id: 'cricket', name: 'Cricket', icon: '🏏' },
    { id: 'tennis', name: 'Tennis', icon: '🎾' },
    { id: 'racing', name: 'F1 Racing', icon: '🏎️' },
  ];

  const filteredAvatars = useMemo(() => {
    const categoryAvatars = ATHLETE_AVATARS[selectedSport] || [];
    if (!searchQuery.trim()) return categoryAvatars;
    return categoryAvatars.filter(
      (a) =>
        a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        a.team.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [selectedSport, searchQuery]);

  const trendingAvatars = useMemo(() => {
    return Object.values(ATHLETE_AVATARS)
      .flat()
      .filter((a) => a.trending);
  }, []);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-950/80 backdrop-blur-2xl"
        />

        {/* Modal Window */}
        <motion.div
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.95, opacity: 0, y: 10 }}
          transition={{ type: 'spring', damping: 25, stiffness: 350 }}
          className="relative w-full max-w-4xl bg-slate-900/90 border border-cyan-500/30 rounded-3xl p-6 shadow-[0_0_50px_rgba(0,240,255,0.15)] flex flex-col max-h-[85vh] overflow-hidden z-10"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-gradient-to-tr from-cyan-500/20 to-rose-500/20 border border-cyan-500/40 rounded-2xl text-cyan-400">
                <Sparkles className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
                  Select Athlete Avatar
                </h2>
                <p className="text-xs text-slate-400">
                  Sub-100ms instant avatar switching across StreamPulse
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 bg-slate-800/80 hover:bg-slate-700 rounded-xl text-slate-400 hover:text-white transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Search & Category Tabs */}
          <div className="mt-5 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search athlete or team name..."
                className="w-full bg-slate-950/70 border border-slate-800 rounded-2xl pl-11 pr-4 py-3 text-xs text-slate-100 focus:outline-none focus:border-cyan-500 transition shadow-inner"
              />
            </div>

            {/* Sport Pills */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
              {sports.map((sport) => {
                const isActive = selectedSport === sport.id;
                return (
                  <button
                    key={sport.id}
                    onClick={() => setSelectedSport(sport.id)}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/25 border border-cyan-400/50 scale-105'
                        : 'bg-slate-950/50 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{sport.icon}</span>
                    <span>{sport.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Grid Content */}
          <div className="mt-4 flex-1 overflow-y-auto pr-1 space-y-6 scrollbar-thin scrollbar-thumb-slate-800">
            {/* Trending Section if no search query */}
            {!searchQuery && (
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-rose-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Flame className="w-4 h-4 fill-current" /> Trending Athletes
                </h3>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-3">
                  {trendingAvatars.map((avatar) => {
                    const isSelected = currentAvatar.id === avatar.id;
                    return (
                      <motion.button
                        whileHover={{ scale: 1.08 }}
                        whileTap={{ scale: 0.95 }}
                        key={`trending-${avatar.id}`}
                        onClick={() => {
                          onSelectAvatar(avatar);
                          onClose();
                        }}
                        className={`relative aspect-square rounded-2xl overflow-hidden border transition-all ${
                          isSelected
                            ? 'border-cyan-400 ring-4 ring-cyan-500/30'
                            : 'border-slate-800 hover:border-cyan-500/50'
                        }`}
                      >
                        <img
                          src={avatar.image}
                          alt={avatar.name}
                          loading="eager"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-transparent opacity-80" />
                        {isSelected && (
                          <div className="absolute top-1.5 right-1.5 p-1 bg-cyan-500 rounded-full text-slate-950">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        )}
                        <span className="absolute bottom-1.5 inset-x-1 text-[10px] font-bold text-white truncate px-1 text-center">
                          {avatar.name.split(' ')[0]}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Category Avatars */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-cyan-400" />
                {sports.find((s) => s.id === selectedSport)?.name} Roster
              </h3>

              {filteredAvatars.length === 0 ? (
                <p className="text-xs text-slate-500 italic py-6 text-center">
                  No athletes found matching "{searchQuery}"
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-4">
                  {filteredAvatars.map((avatar) => {
                    const isSelected = currentAvatar.id === avatar.id;
                    return (
                      <motion.button
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        key={avatar.id}
                        onClick={() => {
                          onSelectAvatar(avatar);
                          onClose();
                        }}
                        className={`group relative bg-slate-950/60 border rounded-2xl p-3 text-left transition flex flex-col items-center gap-2.5 ${
                          isSelected
                            ? 'border-cyan-400 bg-cyan-500/10 shadow-lg shadow-cyan-500/10 ring-2 ring-cyan-400/40'
                            : 'border-slate-800/80 hover:border-cyan-500/40 hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="relative w-16 h-16 rounded-full overflow-hidden border-2 border-slate-700 group-hover:border-cyan-400 transition">
                          <img
                            src={avatar.image}
                            alt={avatar.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          {isSelected && (
                            <div className="absolute inset-0 bg-cyan-500/30 flex items-center justify-center">
                              <Check className="w-6 h-6 text-white stroke-[3]" />
                            </div>
                          )}
                        </div>

                        <div className="text-center space-y-0.5 w-full">
                          <p className="text-xs font-bold text-white truncate w-full group-hover:text-cyan-300 transition">
                            {avatar.name}
                          </p>
                          <p className="text-[10px] text-slate-400 truncate w-full">
                            {avatar.team}
                          </p>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Footer Note */}
          <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
            <span>Instant local state sync (&lt;100ms)</span>
            <span className="text-cyan-400 font-medium">StreamPulse Arena HUD</span>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
