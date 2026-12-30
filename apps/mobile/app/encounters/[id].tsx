import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { EncounterAssessment, EncounterDetail, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, COLORS, EncounterStatusBadge, Eyebrow, Field, formatDateTime, Heading, Notice, Row, Screen, StateBox } from '../../lib/ui';

type AssessmentForm = { chiefComplaint: string; relevantHistory: string; examinationFindings: string; rehabilitationGoals: string; planAndInterventions: string; outcomeEvaluation: string; changeReason: string; };
const emptyAssessment: AssessmentForm = { chiefComplaint: '', relevantHistory: '', examinationFindings: '', rehabilitationGoals: '', planAndInterventions: '', outcomeEvaluation: '', changeReason: '' };
function toAssessmentForm(a?: EncounterAssessment | null): AssessmentForm {
  if (!a) return emptyAssessment;
  return { chiefComplaint: a.chiefComplaint ?? '', relevantHistory: a.relevantHistory ?? '', examinationFindings: a.examinationFindings ?? '', rehabilitationGoals: a.rehabilitationGoals ?? '', planAndInterventions: a.planAndInterventions ?? '', outcomeEvaluation: a.outcomeEvaluation ?? '', changeReason: '' };
}

export default function EncounterDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = String(params.id ?? '');
  const { user, request } = useAuth();
  const [encounter, setEncounter] = useState<EncounterDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<AssessmentForm>(emptyAssessment);
  const [progressSummary, setProgressSummary] = useState('');
  const [progressFollowUp, setProgressFollowUp] = useState('');
  const [progressReason, setProgressReason] = useState('');

  const load = useCallback(async (showSpinner = true) => {
    if (!id) return;
    if (showSpinner) setLoading(true);
    setLoadError(null);
    try {
      const data = await request<EncounterDetail>(`/encounters/${id}`);
      setEncounter(data);
      const latestA = data.assessments?.[data.assessments.length - 1] ?? null;
      setAssessment(toAssessmentForm(latestA));
      const latestP = data.progressNotes?.[data.progressNotes.length - 1] ?? null;
      setProgressSummary(latestP?.sessionSummary ?? '');
      setProgressFollowUp(latestP?.followUp ?? '');
      setProgressReason('');
    } catch (err) { setLoadError(errorMessage(err, 'Gagal memuat encounter.')); }
    finally { if (showSpinner) setLoading(false); }
  }, [id, request]);

  useEffect(() => { if (user?.role === 'FISIOTERAPIS') void load(); }, [user?.role, load]);

  async function runAction(action: () => Promise<unknown>, successText: string) {
    setActionError(null); setSuccess(null); setBusy(true);
    try { await action(); await load(false); setSuccess(successText); }
    catch (err) { setActionError(errorMessage(err, 'Aksi gagal. Coba lagi.')); }
    finally { setBusy(false); }
  }

  function handleSaveAssessment() {
    const body: Record<string, string> = {};
    (Object.keys(emptyAssessment) as (keyof AssessmentForm)[]).forEach((k) => { const v = assessment[k].trim(); if (v) body[k] = v; });
    const { changeReason, ...clinical } = body;
    if (Object.keys(clinical).length === 0) { setActionError('Isi minimal satu bidang asesmen sebelum menyimpan.'); return; }
    void runAction(() => request(`/encounters/${id}/assessments`, { method: 'POST', body: JSON.stringify(body) }), 'Asesmen berhasil disimpan sebagai revisi baru.');
  }

  function handleSaveProgress() {
    const summary = progressSummary.trim();
    if (!summary) { setActionError('Ringkasan sesi wajib diisi.'); return; }
    const body: Record<string, string> = { sessionSummary: summary };
    const follow = progressFollowUp.trim(); const reason = progressReason.trim();
    if (follow) body.followUp = follow; if (reason) body.changeReason = reason;
    void runAction(() => request(`/encounters/${id}/progress`, { method: 'POST', body: JSON.stringify(body) }), 'Catatan progres berhasil disimpan sebagai revisi baru.');
  }

  function confirmStatus(status: 'COMPLETED' | 'CANCELLED', title: string, message: string, ok: string) {
    Alert.alert(title, message, [
      { text: 'Batal', style: 'cancel' },
      { text: ok, style: status === 'CANCELLED' ? 'destructive' : 'default', onPress: () => void runAction(() => request(`/encounters/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }), status === 'COMPLETED' ? 'Encounter diselesaikan.' : 'Encounter dibatalkan.') },
    ]);
  }

  function handleRelease() {
    Alert.alert('Bagikan progres ke pasien?', 'Progres terbaru akan dapat dilihat oleh pasien. Pastikan ringkasannya sudah benar.', [
      { text: 'Batal', style: 'cancel' },
      { text: 'Bagikan', onPress: () => void runAction(() => request(`/encounters/${id}/release`, { method: 'POST' }), 'Progres berhasil dibagikan ke pasien.') },
    ]);
  }

  if (user?.role !== 'FISIOTERAPIS') return null;
  const canWrite = Boolean(encounter && encounter.status !== 'CANCELLED');
  const canClose = encounter?.status === 'IN_PROGRESS';
  const canRelease = encounter?.status === 'COMPLETED';
  const latestA = encounter?.assessments?.[encounter.assessments.length - 1] ?? null;
  const latestP = encounter?.progressNotes?.[encounter.progressNotes.length - 1] ?? null;

  return (
    <Screen>
      <Eyebrow>DETAIL ENCOUNTER</Eyebrow>
      <StateBox loading={loading} error={loadError} onRetry={() => void load()}>
        {encounter ? (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 8 }}>
              <Heading style={{ flexShrink: 1 }}>{encounter.booking?.serviceNameSnapshot ?? 'Encounter'}</Heading>
              <EncounterStatusBadge status={encounter.status} />
            </View>
            <Card>
              <Row label="Jadwal booking" value={encounter.booking?.scheduledAt ? formatDateTime(encounter.booking.scheduledAt) : null} />
              <Row label="Dibuat" value={formatDateTime(encounter.createdAt)} />
              <Row label="Selesai" value={encounter.completedAt ? formatDateTime(encounter.completedAt) : null} />
              <Row label="Dibatalkan" value={encounter.cancelledAt ? formatDateTime(encounter.cancelledAt) : null} />
              <Row label="Dibagikan ke pasien" value={encounter.releasedToCustomerAt ? formatDateTime(encounter.releasedToCustomerAt) : null} />
              <Row label="Versi progres dibagikan" value={encounter.releasedProgressVersion ? `v${encounter.releasedProgressVersion}` : null} />
              {encounter.statusReason ? <Row label="Alasan status" value={encounter.statusReason} /> : null}
            </Card>

            {actionError ? <Notice>{actionError}</Notice> : null}
            {success ? <Notice tone="success">{success}</Notice> : null}
            {encounter.status === 'CANCELLED' ? <Notice tone="info">Encounter ini dibatalkan. Data tetap bisa dilihat, tetapi tidak bisa diubah.</Notice> : null}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Asesmen Terbaru</Heading>
            <Card>
              {latestA ? (<>
                <Row label="Versi" value={`v${latestA.version}`} />
                <Row label="Waktu" value={formatDateTime(latestA.createdAt)} />
                <Row label="Keluhan utama" value={latestA.chiefComplaint} />
                <Row label="Riwayat relevan" value={latestA.relevantHistory} />
                <Row label="Temuan pemeriksaan" value={latestA.examinationFindings} />
                <Row label="Tujuan rehabilitasi" value={latestA.rehabilitationGoals} />
                <Row label="Rencana dan intervensi" value={latestA.planAndInterventions} />
                <Row label="Evaluasi hasil" value={latestA.outcomeEvaluation} />
                {latestA.changeReason ? <Row label="Alasan perubahan" value={latestA.changeReason} /> : null}
              </>) : <Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada asesmen.</Text>}
            </Card>

            {canWrite ? (
              <Card>
                <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800' }}>Tambah / Koreksi Asesmen</Text>
                <Text style={{ color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 4 }}>Simpan akan membuat revisi baru. Isi hanya yang relevan; tidak ada isian otomatis.</Text>
                <Field label="Keluhan utama" value={assessment.chiefComplaint} onChangeText={(v) => setAssessment((s) => ({ ...s, chiefComplaint: v }))} multiline placeholder="Tulis keluhan utama pasien" />
                <Field label="Riwayat relevan" value={assessment.relevantHistory} onChangeText={(v) => setAssessment((s) => ({ ...s, relevantHistory: v }))} multiline placeholder="Tulis riwayat yang relevan" />
                <Field label="Temuan pemeriksaan" value={assessment.examinationFindings} onChangeText={(v) => setAssessment((s) => ({ ...s, examinationFindings: v }))} multiline placeholder="Tulis temuan pemeriksaan" />
                <Field label="Tujuan rehabilitasi" value={assessment.rehabilitationGoals} onChangeText={(v) => setAssessment((s) => ({ ...s, rehabilitationGoals: v }))} multiline placeholder="Tulis tujuan rehabilitasi" />
                <Field label="Rencana dan intervensi" value={assessment.planAndInterventions} onChangeText={(v) => setAssessment((s) => ({ ...s, planAndInterventions: v }))} multiline placeholder="Tulis rencana dan intervensi" />
                <Field label="Evaluasi hasil" value={assessment.outcomeEvaluation} onChangeText={(v) => setAssessment((s) => ({ ...s, outcomeEvaluation: v }))} multiline placeholder="Tulis evaluasi hasil" />
                <Field label="Alasan perubahan (opsional)" value={assessment.changeReason} onChangeText={(v) => setAssessment((s) => ({ ...s, changeReason: v }))} placeholder="Isi jika ini koreksi atau pembaruan" />
                <Button label="Simpan Asesmen" loading={busy} onPress={handleSaveAssessment} />
              </Card>
            ) : null}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Riwayat Asesmen</Heading>
            {encounter.assessments && encounter.assessments.length > 0 ? encounter.assessments.slice().reverse().map((a) => (
              <Card key={a.id}>
                <Text style={{ color: COLORS.ink, fontSize: 14, fontWeight: '800' }}>Versi {a.version}</Text>
                <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 2 }}>{formatDateTime(a.createdAt)}</Text>
                {a.changeReason ? <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 6 }}>Alasan: {a.changeReason}</Text> : null}
              </Card>
            )) : <Card><Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada riwayat asesmen.</Text></Card>}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Progres Terbaru</Heading>
            <Card>
              {latestP ? (<>
                <Row label="Versi" value={`v${latestP.version}`} />
                <Row label="Waktu" value={formatDateTime(latestP.createdAt)} />
                <Row label="Ringkasan sesi" value={latestP.sessionSummary} />
                <Row label="Tindak lanjut" value={latestP.followUp} />
                {latestP.changeReason ? <Row label="Alasan perubahan" value={latestP.changeReason} /> : null}
              </>) : <Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada catatan progres.</Text>}
            </Card>

            {canWrite ? (
              <Card>
                <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800' }}>Tambah / Koreksi Progres</Text>
                <Text style={{ color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 4 }}>Simpan akan membuat revisi baru. Ringkasan sesi wajib diisi.</Text>
                <Field label="Ringkasan sesi" value={progressSummary} onChangeText={setProgressSummary} multiline placeholder="Tulis ringkasan sesi" />
                <Field label="Tindak lanjut (opsional)" value={progressFollowUp} onChangeText={setProgressFollowUp} multiline placeholder="Tulis tindak lanjut bila ada" />
                <Field label="Alasan koreksi / catatan tambahan (opsional)" value={progressReason} onChangeText={setProgressReason} placeholder="Isi jika ini koreksi atau pembaruan" />
                <Button label="Simpan Progres" loading={busy} onPress={handleSaveProgress} />
              </Card>
            ) : null}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Riwayat Progres</Heading>
            {encounter.progressNotes && encounter.progressNotes.length > 0 ? encounter.progressNotes.slice().reverse().map((p) => (
              <Card key={p.id}>
                <Text style={{ color: COLORS.ink, fontSize: 14, fontWeight: '800' }}>Versi {p.version}</Text>
                <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 2 }}>{formatDateTime(p.createdAt)}</Text>
                <Text style={{ color: COLORS.ink, fontSize: 14, lineHeight: 20, marginTop: 8 }}>{p.sessionSummary}</Text>
                {p.followUp ? <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 6 }}>Tindak lanjut: {p.followUp}</Text> : null}
                {p.changeReason ? <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>Alasan: {p.changeReason}</Text> : null}
              </Card>
            )) : <Card><Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada riwayat progres.</Text></Card>}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Status Encounter</Heading>
            {canClose ? (
              <Card>
                <Text style={{ color: COLORS.muted, fontSize: 14, lineHeight: 20 }}>Selesaikan encounter setelah sesi selesai. Batalkan jika encounter tidak dilanjutkan.</Text>
                <Button label="Selesaikan Encounter" loading={busy} onPress={() => confirmStatus('COMPLETED', 'Selesaikan encounter?', 'Status encounter akan menjadi selesai.', 'Selesaikan')} />
                <Button label="Batalkan Encounter" variant="danger" disabled={busy} onPress={() => confirmStatus('CANCELLED', 'Batalkan encounter?', 'Status encounter akan menjadi dibatalkan.', 'Batalkan')} />
              </Card>
            ) : null}
            {canRelease ? (
              <Card>
                <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800' }}>Bagikan Progres ke Pasien</Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  {encounter.releasedToCustomerAt ? `Sudah dibagikan (${formatDateTime(encounter.releasedToCustomerAt)}, v${encounter.releasedProgressVersion ?? '-'}). Anda bisa membagikan ulang versi terbaru.` : 'Encounter selesai. Bagikan progres agar pasien bisa melihat ringkasan progres terbaru.'}
                </Text>
                <Button label={encounter.releasedToCustomerAt ? 'Bagikan Ulang Progres' : 'Bagikan Progres ke Pasien'} loading={busy} onPress={handleRelease} />
              </Card>
            ) : null}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Riwayat Status</Heading>
            {encounter.statusHistory && encounter.statusHistory.length > 0 ? (
              <Card>
                {encounter.statusHistory.map((entry, index, history) => (
                  <View key={entry.id ?? `${entry.createdAt}-${index}`} style={{ paddingVertical: 10, borderBottomWidth: index < history.length - 1 ? 1 : 0, borderBottomColor: COLORS.border }}>
                    <Text style={{ color: COLORS.ink, fontSize: 14, fontWeight: '700' }}>{entry.fromStatus ? `${({'IN_PROGRESS':'Sedang Berjalan','COMPLETED':'Selesai','CANCELLED':'Dibatalkan'} as Record<string,string>)[entry.fromStatus] ?? entry.fromStatus} → ` : ''}{({'IN_PROGRESS':'Sedang Berjalan','COMPLETED':'Selesai','CANCELLED':'Dibatalkan'} as Record<string,string>)[entry.toStatus] ?? entry.toStatus}</Text>
                    <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 3 }}>{formatDateTime(entry.createdAt)}</Text>
                    {entry.reason ? <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>{entry.reason}</Text> : null}
                  </View>
                ))}
              </Card>
            ) : <Card><Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada riwayat status.</Text></Card>}
          </>
        ) : null}
      </StateBox>
    </Screen>
  );
}
