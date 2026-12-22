import { useRouteState } from '../../utils/useRouteState';
/* Updated to use Real API */
import { useState, useEffect } from 'react';
import axios from '@/utils/axiosConfig';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '../ui/dialog';
import { UserPlus, Trash2, Building2 } from 'lucide-react';
import { Badge } from '../ui/badge';
import { toast } from 'sonner';

interface Vendor {
  _id: string; // Backend returns _id
  vendor_no: number;
  vendor_name: string;
  vendor_code?: string;
  status: 'active' | 'inactive';
}

export function VendorManagement({ registrationOnly = false, onRegistered }: { registrationOnly?: boolean; onRegistered?: (vendor: Vendor) => void } = {}) {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useRouteState("vendor-search", "", {replace:true});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const filteredVendors = vendors.filter(v => [v.vendor_name, v.vendor_no, v.vendor_code].some(value => String(value || '').toLowerCase().includes(search.toLowerCase())));

  const fetchVendors = async () => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const res = await axios.get(`/core-vendors`, { withCredentials: true });
      if (res.data.success) {
        setVendors(res.data.data);
      }
    } catch (error) {
      console.error("Error fetching vendors:", error);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!registrationOnly) fetchVendors();
  }, []);

  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [newVendor, setNewVendor] = useState({
    vendor_no: '',
    vendor_name: '',
    vendor_code: '',
  });

  const handleAddVendor = async () => {
    if (saving) return;
    setFormError('');
    if (!newVendor.vendor_name.trim() || !Number.isInteger(Number(newVendor.vendor_no)) || Number(newVendor.vendor_no) <= 0) {
      setFormError('Enter a vendor name and a positive whole vendor number.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...newVendor,
        vendor_name: newVendor.vendor_name.trim(),
        vendor_no: parseInt(newVendor.vendor_no)
      };
      const response = await axios.post(`/core-vendors`, payload, { withCredentials: true });
      onRegistered?.(response.data.data);
      toast.success('Vendor registered successfully!');
      setNewVendor({ vendor_name: '', vendor_no: '', vendor_code: '' });
      setIsAddDialogOpen(false);
      fetchVendors(); // Refresh list
    } catch (error: any) {
      setFormError(error.response?.data?.error?.includes('E11000') ? 'This vendor number is already registered.' : error.response?.data?.error || 'Failed to register vendor. Please retry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVendor = async (id: string) => {
    if (!window.confirm('Delete this vendor?')) return;
    try {
      await axios.delete(`/core-vendors/${id}`, { withCredentials: true });
      setVendors(vendors.filter(v => v._id !== id));
      toast.success('Vendor deleted successfully!');
    } catch (error) {
      console.error("Error deleting vendor:", error);
      toast.error('Failed to delete vendor');
    }
  };

  const registrationForm = <>            <DialogHeader>
              <DialogTitle>Register New Vendor</DialogTitle>
              <DialogDescription>
                Add a new core supplier to the system.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="vendorNo">Vendor No *</Label>
                <Input
                  id="vendorNo"
                  type="number"
                  placeholder="Enter vendor number"
                  value={newVendor.vendor_no}
                  onChange={(e) => setNewVendor({ ...newVendor, vendor_no: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="vendorName">Vendor Name *</Label>
                <Input
                  id="vendorName"
                  placeholder="Enter vendor name"
                  value={newVendor.vendor_name}
                  onChange={(e) => setNewVendor({ ...newVendor, vendor_name: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="vendorCode">Vendor Code</Label>
                <Input
                  id="vendorCode"
                  placeholder="Enter vendor code"
                  value={newVendor.vendor_code}
                  onChange={(e) => setNewVendor({ ...newVendor, vendor_code: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div className="hidden">
                {/* Omitting address for now as requested by UI simplicity for core vendors */}
              </div>
              {formError && <p role="alert" className="text-sm text-red-700">{formError}</p>}
              <Button onClick={handleAddVendor} disabled={saving} className="w-full bg-[#003a70] hover:bg-[#002a50]">
                {saving ? "Registering..." : "Register Vendor"}
              </Button>
            </div>
</>;
  if (registrationOnly) return registrationForm;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2>Core Vendor Management</h2>
          <p className="text-gray-500 mt-1">Register and manage core suppliers</p>
        </div>
        <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-[#003a70] hover:bg-[#002a50]">
              <UserPlus className="w-4 h-4 mr-2" />
              Register Vendor
            </Button>
          </DialogTrigger>
          <DialogContent>
            {registrationForm}
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <p className="text-sm text-gray-500">Total Vendors</p>
          <h3 className="mt-1">{vendors.length}</h3>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500">Active Vendors</p>
          <h3 className="mt-1 text-green-600">{vendors.filter(v => v.status === 'active').length}</h3>
        </Card>
      </div>

      <Input aria-label="Search vendors" placeholder="Search vendor name, number or code" value={search} onChange={e => setSearch(e.target.value)} />
      {loadError && <div role="alert">Unable to load vendors. <Button variant="outline" onClick={fetchVendors}>Retry</Button></div>}
      {/* Vendors Table */}
      <Card className="p-6">
        <h3 className="mb-4">Registered Vendors</h3>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="text-left p-3 text-sm">Vendor No</th>
                <th className="text-left p-3 text-sm">Vendor Name</th>
                <th className="text-left p-3 text-sm">Vendor Code</th>
                <th className="text-left p-3 text-sm">Status</th>
                <th className="text-right p-3 text-sm">Actions</th>
              </tr>
            </thead>
            <tbody>
              {!loadError && (isLoading || !filteredVendors.length) && <tr><td colSpan={5} className="p-6 text-center text-gray-500">{isLoading ? "Loading vendors..." : search ? "No vendors match your search." : "No vendors registered. Register a vendor to get started."}</td></tr>}
              {filteredVendors.map((vendor) => (
                <tr key={vendor._id} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="p-3 font-medium">
                    {vendor.vendor_no}
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-5 h-5 text-gray-400" />
                      <span className="font-medium">{vendor.vendor_name}</span>
                    </div>
                  </td>
                  <td className="p-3">{vendor.vendor_code || 'N/A'}</td>
                  <td className="p-3">
                    <Badge className={vendor.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}>
                      {vendor.status}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={"Delete " + vendor.vendor_name}
                        onClick={() => handleDeleteVendor(vendor._id)}
                      >
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
