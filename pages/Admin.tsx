import React, { useState, useEffect } from 'react';
import { api } from '../supabaseClient';
import { useAuth } from '../App';
import { User, UserRole } from '../types';
import { Trash2, Plus, AlertCircle, Loader, KeyRound, Eye, EyeOff, X, Save } from 'lucide-react';
import { useDialog } from '../components/Dialog';

export default function AdminPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [newUser, setNewUser] = useState({ username: '', password: '', name: '', role: UserRole.DOCTOR });
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Edit password modal state
  const [editingPasswordUser, setEditingPasswordUser] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const dialog = useDialog();

  const fetchUsers = async () => {
    const { data } = await api.getUsers();
    // Blindagem
    setUsers((data as User[]) || []);
  };

  useEffect(() => { fetchUsers(); }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    
    try {
      const { error: apiError } = await api.createUser(newUser);
      if (apiError) throw apiError;
      
      setNewUser({ username: '', password: '', name: '', role: UserRole.DOCTOR });
      fetchUsers();
    } catch (err: any) {
      setError(err.message || 'Erro ao criar usuário.');
    } finally {
      setLoading(false);
    }
  };

  const openEditPasswordModal = (targetUser: User) => {
    setEditingPasswordUser(targetUser);
    setNewPassword('');
    setConfirmPassword('');
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setPasswordError('');
  };

  const closeEditPasswordModal = () => {
    if (savingPassword) return;
    setEditingPasswordUser(null);
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError('');
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPasswordUser) return;

    if (currentUser?.role !== UserRole.ADMIN) {
      setPasswordError('Apenas administradores podem alterar senhas de usuários.');
      return;
    }

    const trimmedPassword = newPassword.trim();
    if (!trimmedPassword) {
      setPasswordError('Informe a nova senha.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('As senhas não coincidem.');
      return;
    }

    setSavingPassword(true);
    setPasswordError('');

    try {
      const { error: apiError } = await api.updateUser(editingPasswordUser.id, { password: trimmedPassword });
      if (apiError) throw apiError;

      const updatedUserName = editingPasswordUser.name;
      setEditingPasswordUser(null);
      setNewPassword('');
      setConfirmPassword('');
      await fetchUsers();
      await dialog.alert('Senha Atualizada', `A senha de "${updatedUserName}" foi alterada com sucesso.`);
    } catch (err: any) {
      setPasswordError(err.message || 'Erro ao atualizar a senha.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.confirm(
      "Excluir Usuário", 
      "Tem certeza que deseja excluir este usuário? Todas as informações vinculadas a ele serão perdidas.", 
      "danger"
    );

    if (!confirmed) return;

    setDeletingId(id);
    const originalUsers = [...users];
    
    // 1. Otimismo: Remove da tela imediatamente
    setUsers(prev => prev.filter(u => u.id !== id));

    try {
      // 2. Chama a API (que agora usa RPC no banco para limpar tudo)
      const { error } = await api.deleteUser(id);
      if (error) throw error;
      
      // Sucesso total
    } catch (err: any) {
      console.error(err);
      // 3. Rollback se der erro grave
      setUsers(originalUsers);
      dialog.alert("Erro ao excluir", `Falha técnica: ${err.message}. Tente atualizar o SQL do banco.`);
    } finally {
      setDeletingId(null);
    }
  };

  // Proteção
  const safeUsers = users || [];

  return (
    <div className="space-y-6 animate-fade-in-up">
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold text-slate-900">Gerenciamento de Usuários</h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Create Form */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 h-fit">
          <h3 className="font-semibold text-lg mb-4 flex items-center gap-2 text-slate-800">
            <div className="p-2 bg-blue-50 rounded-lg text-blue-900"><Plus size={20} /></div>
            Novo Usuário
          </h3>
          
          {error && (
            <div className="mb-4 p-3 bg-red-50 text-red-700 text-sm rounded-lg flex items-center gap-2">
              <AlertCircle size={16} /> <span className="flex-1">{error}</span>
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="text-sm font-medium text-slate-700">Nome Completo</label>
              <input 
                required
                className="w-full mt-1 px-3 py-2 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none transition-all"
                value={newUser.name}
                onChange={e => setNewUser({...newUser, name: e.target.value})}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-slate-700">Username</label>
              <input 
                required
                className="w-full mt-1 px-3 py-2 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none transition-all"
                value={newUser.username}
                onChange={e => setNewUser({...newUser, username: e.target.value})}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-slate-700">Senha</label>
              <input 
                required
                type="password"
                className="w-full mt-1 px-3 py-2 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none transition-all"
                value={newUser.password}
                onChange={e => setNewUser({...newUser, password: e.target.value})}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-slate-700">Função</label>
              <select 
                className="w-full mt-1 px-3 py-2 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none"
                value={newUser.role}
                onChange={e => setNewUser({...newUser, role: e.target.value as UserRole})}
              >
                <option value="doctor">Médico</option>
                <option value="receptionist">Atendente</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button 
              disabled={loading}
              className="w-full bg-blue-900 hover:bg-blue-800 text-white font-medium py-2.5 rounded-lg transition-all shadow-md hover:shadow-lg disabled:opacity-50"
            >
              {loading ? 'Salvando...' : 'Adicionar Usuário'}
            </button>
          </form>
        </div>

        {/* List */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-left">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-6 py-4 font-semibold text-slate-600 text-sm">Nome</th>
                <th className="px-6 py-4 font-semibold text-slate-600 text-sm">Username</th>
                <th className="px-6 py-4 font-semibold text-slate-600 text-sm">Função</th>
                <th className="px-6 py-4 font-semibold text-slate-600 text-sm text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {safeUsers.map(u => (
                <tr key={u.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-6 py-4 font-medium text-slate-800">{u.name}</td>
                  <td className="px-6 py-4 text-slate-500">{u.username}</td>
                  <td className="px-6 py-4">
                    <span className={`
                      px-2.5 py-1 rounded-full text-xs font-semibold
                      ${u.role === 'admin' ? 'bg-purple-100 text-purple-700' : 
                        u.role === 'doctor' ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}
                    `}>
                      {u.role === 'doctor' ? 'Médico' : u.role === 'receptionist' ? 'Atendente' : 'Admin'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEditPasswordModal(u)}
                        className="text-slate-400 hover:text-blue-900 transition-colors p-1.5 rounded-lg hover:bg-blue-50"
                        title="Alterar Senha"
                      >
                        <KeyRound size={18} />
                      </button>
                      {u.username !== 'admin' && (
                        <button 
                          type="button"
                          onClick={() => handleDelete(u.id)}
                          disabled={deletingId === u.id}
                          className="text-slate-400 hover:text-red-600 transition-colors p-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50"
                          title="Excluir Usuário"
                        >
                          {deletingId === u.id ? <Loader size={18} className="animate-spin text-red-600"/> : <Trash2 size={18} />}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Password Modal */}
      {editingPasswordUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in">
          <div
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={closeEditPasswordModal}
          />
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md relative overflow-hidden border border-slate-200 animate-scale-in">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-100 text-blue-900 rounded-xl">
                  <KeyRound size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Alterar Senha</h3>
                  <p className="text-xs text-slate-500">
                    {editingPasswordUser.name} (@{editingPasswordUser.username})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeEditPasswordModal}
                disabled={savingPassword}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 rounded-lg transition-colors"
                title="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdatePassword} className="p-6 space-y-4">
              {passwordError && (
                <div className="p-3 bg-red-50 text-red-700 text-sm rounded-lg flex items-center gap-2 border border-red-100">
                  <AlertCircle size={16} className="shrink-0" />
                  <span className="flex-1">{passwordError}</span>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Nova Senha</label>
                <div className="relative">
                  <input
                    required
                    autoFocus
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="Digite a nova senha"
                    className="w-full pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(prev => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                    tabIndex={-1}
                  >
                    {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Confirmar Nova Senha</label>
                <div className="relative">
                  <input
                    required
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Repita a nova senha"
                    className="w-full pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-900 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(prev => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                    tabIndex={-1}
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeEditPasswordModal}
                  disabled={savingPassword}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="px-5 py-2 bg-blue-900 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg shadow-md shadow-blue-900/20 flex items-center gap-2 transition-all disabled:opacity-50"
                >
                  {savingPassword ? <Loader size={16} className="animate-spin" /> : <Save size={16} />}
                  {savingPassword ? 'Salvando...' : 'Salvar Senha'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}