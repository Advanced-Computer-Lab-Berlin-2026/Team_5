import { User } from '../models/User.js';
import { RefreshSession } from '../models/RefreshSession.js';
import { Category } from '../models/Category.js';
import { Item } from '../models/Item.js';
import { deleteUserAccount } from '../services/userAccountService.js';
import mongoose from 'mongoose';
import joi from 'joi';
import bcrypt from 'bcrypt';

async function updateSuspension(req, res) {
    try {
        const userId = req.params.id;
        const { suspended } = req.body ?? {};
        if (typeof suspended !== 'boolean') {
            return res.status(400).json({ error: 'Suspension status must be a boolean.' });
        }
        
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ error: 'User not found.' });
        }
        if (user.role !== 'member' && user.role !== 'lender') {
            return res.status(403).json({ error: 'You can only suspend members or lenders.' });
        }
        user.suspended = suspended;
        await user.save();
        if(suspended) {
            await RefreshSession.deleteMany({ userId: user._id });
        }
        res.status(200).json({ message: `User suspension status updated to ${suspended}.` });
    } catch (error) {
        console.error('Error updating suspension status:', error);
        res.status(500).json({ error: 'An error occurred while updating suspension status.' });
    }
}

async function viewUserDetails(req, res) {
    try {
        const userId = req.params.id;
        const profileFields = 'username role profile.name profile.email profile.phone profile.address suspended';
        const user = await User.findById(userId).select(profileFields);
        if (!user) {
            return res.status(404).json({ error: 'User not found.' });
        }
        if (user.role !== 'member' && user.role !== 'lender') {
            return res.status(403).json({ error: 'You can only view details of members or lenders.' });
        }
        res.status(200).json({ user });
    } catch (error) {
        console.error('Error viewing user details:', error);
        res.status(500).json({ error: 'An error occurred while viewing user details.' });
    }
}

async function updateCategoryDepositMultiplier(req, res) {
    try {
        const { depositMultiplier } = req.body ?? {};
        if (
            typeof depositMultiplier !== 'number' ||
            !Number.isFinite(depositMultiplier) ||
            depositMultiplier < 1
        ) {
            return res.status(400).json({
                error: 'Deposit multiplier must be a finite number greater than or equal to 1.'
            });
        }

        const category = await Category.findById(req.params.id);
        if (!category) {
            return res.status(404).json({ error: 'Category not found.' });
        }

        category.depositMultiplier = depositMultiplier;
        await category.save();

        return res.status(200).json({ category });
    } catch (error) {
        console.error('Error updating category deposit multiplier:', error);
        return res.status(500).json({
            error: 'An error occurred while updating the category deposit multiplier.'
        });
    }
}

async function listUsers(req, res) {
    try {
        const role = req.query?.role === 'admin' ? 'admin' : { $in: ['member', 'lender'] };
        const users = await User.find({ role }).select('username role profile.name profile.email profile.phone verification.status suspended')
        .sort({ createdAt: -1 });
        res.status(200).json({ users });
    } catch (error) {
        console.error('Error listing items:', error);
        res.status(500).json({ error: 'An error occurred while listing users.' });
    }
}

async function listItems(req,res) {
    try{
        const items = await Item.find({}).sort({ createdAt: -1 });
        res.status(200).json({ items });
    } catch (error) {
        console.error('Error listing users:', error);
        res.status(500).json({ error: 'An error occurred while listing items.' });
    }
    
}

async function removeUser(req, res) {
  try {
    const userId = req.params.id;
    const user = await User.findById(userId);
    if (!user) {
    return res.status(404).json({ error: 'User not found.' });
    }
    const session = await mongoose.startSession();

    try {
    await session.withTransaction(async () => {
        await deleteUserAccount(userId, session);
    });
    } finally {
        await session.endSession();
    }
    if (req.user.id === userId) {
        res.clearCookie('accessToken', { path: '/' });
        res.clearCookie('refreshToken', { path: '/api/auth' });
    }
    res.status(200).json({
        message: 'User deleted successfully.'
    });

  } catch (error) {
    console.error('Error removing user:', error);
    res.status(500).json({
      error: 'An error occurred while removing the user.'
    });
  }
}

const searchableUserRoles = { role: { $in: ['member', 'lender'] } };
const userSearchFields = {
    username: 1,
    role: 1,
    'profile.name': 1,
    'profile.email': 1,
    'profile.phone': 1,
    'verification.status': 1,
    suspended: 1
};

function findUsersByLiteral(field, value) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return User.find(
        { ...searchableUserRoles, [field]: { $regex: escaped, $options: 'i' } },
        userSearchFields,
        { sort: { [field]: 1, _id: 1 }, lean: true }
    );
}

async function findUsersByName(name) {
    try {
        return await User.aggregate([
            {
                $search: {
                    index: 'user_name_search',
                    autocomplete: {
                        query: name,
                        path: 'profile.name',
                        tokenOrder: 'sequential',
                        fuzzy: { maxEdits: 1, prefixLength: 0 }
                    }
                }
            },
            { $match: searchableUserRoles },
            { $project: { ...userSearchFields, score: { $meta: 'searchScore' } } },
            { $sort: { score: -1 } }
        ]);
    } catch (error) {
        const unsupportedStage = error.code === 40324 && error.message?.includes("'$search'");
        if (error.code !== 31082 && error.codeName !== 'SearchNotEnabled' && !unsupportedStage) throw error;
        return findUsersByLiteral('profile.name', name);
    }
}

async function searchUsers(req,res){
    try {
        const { name, username } = req.query;
        if (typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({
                error: 'Name must be a non-empty string.'
            });
        }
        if (username !== undefined && (typeof username !== 'string' || !username.trim())) {
            return res.status(400).json({ error: 'Username must be a non-empty string.' });
        }
        const [nameMatches, usernameMatches] = await Promise.all([
            findUsersByName(name.trim()),
            username === undefined ? [] : findUsersByLiteral('username', username.trim())
        ]);
        const usersById = new Map(nameMatches.map(user => [String(user._id), user]));
        for (const user of usernameMatches) usersById.set(String(user._id), user);
        const users = [...usersById.values()];
        res.status(200).json({ users });
    } catch (error) {
        console.error('Error searching users:', error);
        res.status(500).json({ error: 'An error occurred while searching users.' });
    }
}

const createAdminSchema = joi.object({
    username: joi.string().trim().min(4).max(20).required(),
    email: joi.string().trim().email().required(),
    password: joi.string().min(6).max(40).required()
});

async function createAdmin(req, res){
    try {
        const { value, error } = createAdminSchema.validate(req.body ?? {});
        if (error) {
            return res.status(400).json({
                error: error.message
            });
        }
        const { username, email, password } = value;
        const existing = await User.findOne({
            $or: [
                { username: username },
                { 'profile.email': email }
            ]
        });
        if (existing) {
            return res.status(409).json({
                error: 'Username or email already exists.'
            });
        }
        const hashedPassword = await bcrypt.hash(password, 10);
        await User.create({
            username: username,
            password: hashedPassword,
            role: 'admin',
            profile: {
                name: username,
                email: email
            }
        });  
        return res.status(201).json({
            message: 'Admin created successfully.'
        });      

    } catch (error) {
        console.error('Error creating admin:', error);

        if (error.code === 11000) {
            return res.status(409).json({
                error: 'Username or email already exists.'
            });
        }

        return res.status(500).json({
            error: 'An error occurred while creating admin.'
        });  
    }

}

export {
    updateSuspension,
    viewUserDetails,
    updateCategoryDepositMultiplier,
    listUsers,
    listItems,
    removeUser,
    searchUsers,
    createAdmin
};
